'use strict';

const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const pool = require('../db');
const authMiddleware = require('../middleware/authMiddleware');
const { analyzePrescriptionFile } = require('../services/prescriptionAnalyzer');
const { matchMedicinesToCatalog } = require('../services/medicineMatcher');

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, '../uploads/prescriptions');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure multer for file upload
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPG, PNG, and PDF files are allowed.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB max file size
  },
});

// Lightweight per-IP rate limiter for AI prescription analysis
const uploadHits = new Map();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_UPLOADS_PER_WINDOW = 15;

function rateLimitUpload(req, res, next) {
  const ip = req.ip || req.connection?.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = uploadHits.get(ip);

  if (!entry || now - entry.windowStart > RATE_WINDOW_MS) {
    uploadHits.set(ip, { count: 1, windowStart: now });
    return next();
  }

  if (entry.count >= MAX_UPLOADS_PER_WINDOW) {
    return res.status(429).json({
      message: 'Too many prescription uploads. Please wait a few minutes and try again.',
    });
  }

  entry.count += 1;
  next();
}

// Optional auth extractor (allows guest upload while associating logged-in users)
function extractOptionalUser(req) {
  try {
    const token = req.cookies && req.cookies.auth_token;
    if (!token || !process.env.JWT_SECRET) return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded.user || null;
  } catch {
    return null;
  }
}

function computeFileHash(filePath) {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function normalizeMimeType(mime) {
  return mime === 'image/jpg' ? 'image/jpeg' : mime;
}

function runMulterUpload(req, res) {
  return new Promise((resolve, reject) => {
    upload.single('prescription')(req, res, (err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

// Upload & AI-analyze prescription endpoint
router.post('/upload', rateLimitUpload, async (req, res) => {
  try {
    await runMulterUpload(req, res);
  } catch (err) {
    return res.status(400).json({ message: err.message || 'Invalid file upload' });
  }

  if (!req.file) {
    return res.status(400).json({ message: 'No file uploaded' });
  }

  const optionalUser = extractOptionalUser(req);
  const userId = optionalUser ? optionalUser.id : null;
  const userNotes = typeof req.body?.userNotes === 'string' ? req.body.userNotes.trim().slice(0, 500) : '';
  const language = req.body?.language === 'hi' ? 'hi' : 'en';
  const normalizedMime = normalizeMimeType(req.file.mimetype);

  let prescriptionId = null;

  try {
    const fileHash = computeFileHash(req.file.path);

    // 1. Insert initial prescription row
    const insertRes = await pool.query(
      `INSERT INTO prescriptions (
        user_id, filename, original_name, file_size, file_path,
        file_hash, mime_type, user_notes, language, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending')
      RETURNING id, uploaded_at`,
      [
        userId,
        req.file.filename,
        req.file.originalname,
        req.file.size,
        req.file.path,
        fileHash,
        normalizedMime,
        userNotes || null,
        language,
      ]
    );
    prescriptionId = insertRes.rows[0].id;

    // 2. Check cache for identical file + language + no custom notes
    let analysis = null;
    let fromCache = false;

    if (!userNotes) {
      const cacheRes = await pool.query(
        `SELECT is_valid_rx, validation_notes, doctor_name, clinic_name, prescription_date,
                disease_overview, extracted_medicines, interaction_warnings
         FROM prescriptions
         WHERE file_hash = $1
           AND language = $2
           AND id <> $3
           AND disease_overview IS NOT NULL
           AND (user_notes IS NULL OR user_notes = '')
         ORDER BY uploaded_at DESC
         LIMIT 1`,
        [fileHash, language, prescriptionId]
      );

      if (cacheRes.rows.length > 0) {
        const cached = cacheRes.rows[0];
        analysis = {
          isValidPrescription: cached.is_valid_rx,
          validationIssues: cached.validation_notes || [],
          metadata: {
            doctorName: cached.doctor_name || '',
            clinicName: cached.clinic_name || '',
            prescriptionDate: cached.prescription_date || '',
          },
          diseaseOverview: cached.disease_overview,
          medicines: cached.extracted_medicines || [],
          safetyChecks: cached.interaction_warnings || {
            duplicateIngredients: [],
            potentialInteractions: [],
            allergyAlerts: [],
          },
        };
        fromCache = true;
      }
    }

    // 3. Call Gemini Vision if not cached
    let aiFallback = false;
    let aiError = null;

    if (!analysis) {
      try {
        analysis = await analyzePrescriptionFile(req.file.path, normalizedMime, {
          userNotes,
          language,
        });
      } catch (aiErr) {
        console.error('[Prescription AI] Analysis error:', aiErr.message);
        aiFallback = true;
        aiError =
          aiErr.statusCode === 503
            ? 'AI analysis is not configured (missing GEMINI_API_KEY). Your prescription was saved for manual pharmacist review.'
            : 'AI reader could not analyze the file automatically right now. Your prescription has been saved for manual pharmacist review.';
      }
    }

    // 4. Match extracted medicines against live inventory + RAG
    let catalogResult = { matchedItems: [], unmatchedItems: [], ragSources: [] };

    if (analysis) {
      catalogResult = await matchMedicinesToCatalog(
        analysis.medicines || [],
        analysis.diseaseOverview?.possibleConditions || []
      );

      // Update database row with AI output
      await pool.query(
        `UPDATE prescriptions SET
          is_valid_rx = $1,
          validation_notes = $2::jsonb,
          doctor_name = $3,
          clinic_name = $4,
          prescription_date = $5,
          disease_overview = $6::jsonb,
          extracted_medicines = $7::jsonb,
          interaction_warnings = $8::jsonb,
          status = $9
         WHERE id = $10`,
        [
          Boolean(analysis.isValidPrescription),
          JSON.stringify(analysis.validationIssues || []),
          analysis.metadata?.doctorName || null,
          analysis.metadata?.clinicName || null,
          analysis.metadata?.prescriptionDate || null,
          JSON.stringify(analysis.diseaseOverview || null),
          JSON.stringify(analysis.medicines || []),
          JSON.stringify(analysis.safetyChecks || {}),
          analysis.isValidPrescription ? 'pending' : 'flagged',
          prescriptionId,
        ]
      );
    } else {
      await pool.query(`UPDATE prescriptions SET status = 'pending_manual_review' WHERE id = $1`, [
        prescriptionId,
      ]);
    }

    res.status(200).json({
      message: aiFallback
        ? 'Prescription saved for pharmacist review'
        : 'Prescription uploaded and analyzed successfully',
      prescriptionId,
      fromCache,
      aiFallback,
      aiError,
      file: {
        filename: req.file.filename,
        originalName: req.file.originalname,
        size: req.file.size,
        mimeType: normalizedMime,
      },
      analysis,
      matchedItems: catalogResult.matchedItems,
      unmatchedItems: catalogResult.unmatchedItems,
      ragSources: catalogResult.ragSources,
    });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ message: 'Failed to process prescription upload' });
  }
});

// Get all prescriptions for logged-in user
router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        id, original_name, file_size, mime_type, status, is_valid_rx,
        validation_notes, doctor_name, clinic_name, prescription_date,
        disease_overview, extracted_medicines, interaction_warnings,
        pharmacist_notes, uploaded_at
       FROM prescriptions
       WHERE user_id = $1
       ORDER BY uploaded_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching user prescriptions:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get single prescription with fresh live catalog matching (for refill / view)
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT * FROM prescriptions WHERE id = $1 AND user_id = $2`,
      [id, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Prescription not found' });
    }

    const rx = result.rows[0];
    const catalogResult = await matchMedicinesToCatalog(
      rx.extracted_medicines || [],
      rx.disease_overview?.possibleConditions || []
    );

    res.json({
      prescriptionId: rx.id,
      status: rx.status,
      uploadedAt: rx.uploaded_at,
      pharmacistNotes: rx.pharmacist_notes,
      file: {
        filename: rx.filename,
        originalName: rx.original_name,
        size: rx.file_size,
        mimeType: rx.mime_type,
      },
      analysis: {
        isValidPrescription: rx.is_valid_rx,
        validationIssues: rx.validation_notes || [],
        metadata: {
          doctorName: rx.doctor_name || '',
          clinicName: rx.clinic_name || '',
          prescriptionDate: rx.prescription_date || '',
        },
        diseaseOverview: rx.disease_overview,
        medicines: rx.extracted_medicines || [],
        safetyChecks: rx.interaction_warnings || {},
      },
      matchedItems: catalogResult.matchedItems,
      unmatchedItems: catalogResult.unmatchedItems,
      ragSources: catalogResult.ragSources,
    });
  } catch (error) {
    console.error('Error fetching prescription detail:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Securely stream uploaded prescription file to its owner
router.get('/:id/file', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT file_path, mime_type, original_name FROM prescriptions WHERE id = $1 AND user_id = $2`,
      [id, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Prescription not found' });
    }

    const rx = result.rows[0];
    if (!rx.file_path || !fs.existsSync(rx.file_path)) {
      return res.status(404).json({ message: 'Prescription file missing on server' });
    }

    res.setHeader('Content-Type', rx.mime_type || 'application/octet-stream');
    res.sendFile(path.resolve(rx.file_path));
  } catch (error) {
    console.error('Error serving prescription file:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
