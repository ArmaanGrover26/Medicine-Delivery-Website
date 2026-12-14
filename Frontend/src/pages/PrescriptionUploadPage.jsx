import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import './PrescriptionUploadPage.css';
import {
  FaUpload, FaFilePdf, FaTimes, FaCheckCircle, FaStethoscope,
  FaShoppingCart, FaExclamationTriangle, FaShieldAlt, FaRobot,
  FaPrint, FaPills, FaClock, FaSun, FaCloudSun, FaMoon, FaPlus, FaMinus
} from 'react-icons/fa';
import { BsFileEarmarkMedicalFill } from 'react-icons/bs';
import { useCart } from '../context/CartContext';
import Chatbot from '../components/Chatbot/Chatbot';

const API = import.meta.env.VITE_API_URL;

const PrescriptionUploadPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { addMultipleToCart, addToCart } = useCart();

  // Upload state
  const [selectedFile, setSelectedFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [userNotes, setUserNotes] = useState('');
  const [language, setLanguage] = useState('en');
  const [uploading, setUploading] = useState(false);
  const [analysisStep, setAnalysisStep] = useState(0);
  const [error, setError] = useState('');

  // Results state
  const [resultData, setResultData] = useState(null);
  const [selectedItems, setSelectedItems] = useState({}); // { [itemKey]: { checked, quantity, product } }
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);

  // Load saved prescription if ?rxId=... is present (e.g. Refill from ProfilePage)
  useEffect(() => {
    const rxId = searchParams.get('rxId');
    if (!rxId) return;

    let cancelled = false;
    const loadSavedRx = async () => {
      try {
        setUploading(true);
        setAnalysisStep(2);
        const res = await fetch(`${API}/api/prescriptions/${rxId}`, {
          credentials: 'include',
        });
        if (!res.ok) {
          throw new Error('Could not load saved prescription.');
        }
        const data = await res.json();
        if (!cancelled) {
          initializeResultState(data);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load prescription.');
      } finally {
        if (!cancelled) setUploading(false);
      }
    };

    loadSavedRx();
    return () => { cancelled = true; };
  }, [searchParams]);

  // Animate progress steps while Gemini analyzes
  useEffect(() => {
    if (!uploading) {
      setAnalysisStep(0);
      return;
    }
    setAnalysisStep(1);
    const t1 = setTimeout(() => setAnalysisStep(2), 1400);
    const t2 = setTimeout(() => setAnalysisStep(3), 3400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [uploading]);

  const initializeResultState = (data) => {
    setResultData(data);
    setAddedFeedback(false);

    const initialSelection = {};
    for (const item of data.matchedItems || []) {
      const isExact = item.matchType === 'exact';
      initialSelection[item.itemKey] = {
        checked: Boolean(item.inStock && isExact),
        quantity: item.extracted?.suggestedQuantity || 1,
        product: item.product,
      };
    }
    setSelectedItems(initialSelection);
  };

  const handleFileSelect = (event) => {
    const file = event.target.files[0];
    if (!file) return;

    const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
    if (!validTypes.includes(file.type)) {
      setError('Please upload only JPG, PNG, or PDF files');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError('File size must be less than 5MB');
      return;
    }

    setError('');
    setSelectedFile(file);

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onloadend = () => setPreview(reader.result);
      reader.readAsDataURL(file);
    } else {
      setPreview(null);
    }
  };

  const handleRemoveFile = () => {
    setSelectedFile(null);
    setPreview(null);
    setError('');
  };

  const handleResetToUpload = () => {
    setResultData(null);
    setSelectedFile(null);
    setPreview(null);
    setSelectedItems({});
    setAddedFeedback(false);
    setError('');
    if (searchParams.get('rxId')) {
      navigate('/upload-prescription', { replace: true });
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setError('Please select a file first');
      return;
    }

    setUploading(true);
    setError('');

    try {
      const formData = new FormData();
      formData.append('prescription', selectedFile);
      formData.append('language', language);
      if (userNotes.trim()) {
        formData.append('userNotes', userNotes.trim());
      }

      const response = await fetch(`${API}/api/prescriptions/upload`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.message || 'Upload failed. Please try again.');
        return;
      }

      initializeResultState(data);
    } catch (err) {
      console.error('Upload error:', err);
      setError('Upload failed. Please check your connection and try again.');
    } finally {
      setUploading(false);
    }
  };

  const toggleItemChecked = (itemKey) => {
    setSelectedItems((prev) => ({
      ...prev,
      [itemKey]: {
        ...prev[itemKey],
        checked: !prev[itemKey]?.checked,
      },
    }));
  };

  const updateItemQuantity = (itemKey, delta) => {
    setSelectedItems((prev) => {
      const current = prev[itemKey];
      if (!current) return prev;
      const nextQty = Math.max(1, Math.min(20, (current.quantity || 1) + delta));
      return {
        ...prev,
        [itemKey]: { ...current, quantity: nextQty },
      };
    });
  };

  const selectedEntries = Object.values(selectedItems).filter(
    (entry) => entry.checked && entry.product
  );

  const selectedSubtotal = selectedEntries.reduce(
    (sum, entry) => sum + Number(entry.product.price || 0) * (entry.quantity || 1),
    0
  );

  const handleAddSelectedToCart = (goToCart = false) => {
    if (selectedEntries.length === 0) return;

    addMultipleToCart(
      selectedEntries.map((e) => ({ product: e.product, quantity: e.quantity })),
      resultData?.prescriptionId || null
    );
    setAddedFeedback(true);

    if (goToCart) {
      navigate('/cart');
    }
  };

  const handleAddAlternative = (altProduct) => {
    addToCart(altProduct, 1);
    setAddedFeedback(true);
  };

  const buildChatInitialQuery = () => {
    if (!resultData?.analysis) return '';
    const conditions = resultData.analysis.diseaseOverview?.possibleConditions?.join(', ');
    const meds = (resultData.analysis.medicines || []).map((m) => m.rawName).join(', ');
    return `Tell me about precautions and side effects for ${meds}${conditions ? ` (Condition: ${conditions})` : ''}`;
  };

  const analysis = resultData?.analysis;
  const overview = analysis?.diseaseOverview;
  const safety = analysis?.safetyChecks;
  const hasSafetyAlerts =
    safety &&
    ((safety.duplicateIngredients && safety.duplicateIngredients.length > 0) ||
      (safety.potentialInteractions && safety.potentialInteractions.length > 0) ||
      (safety.allergyAlerts && safety.allergyAlerts.length > 0));

  const renderConfidenceBadge = (conf) => {
    if (conf === 'high') return <span className="rx-badge badge-green">High Read Confidence</span>;
    if (conf === 'medium') return <span className="rx-badge badge-amber">Verify Handwriting</span>;
    return <span className="rx-badge badge-red">Low Read Confidence</span>;
  };

  return (
    <div className="prescription-upload-page">
      <div className={`upload-container ${resultData ? 'results-wide' : ''}`}>
        <div className="upload-header">
          <BsFileEarmarkMedicalFill className="header-icon" />
          <h1>AI Prescription Reader &amp; Health Overview</h1>
          <p>
            Upload your prescription to auto-match medicines to your cart and get a Gemini AI overview of your condition.
          </p>
        </div>

        {/* ─── STAGE 2: ANALYZING PROGRESS ─── */}
        {uploading && (
          <div className="analyzing-panel">
            <div className="analyzing-spinner" />
            <h3>Analyzing Your Prescription with Gemini AI...</h3>
            <div className="analyzing-steps">
              <div className={`step-pill ${analysisStep >= 1 ? 'active' : ''}`}>
                1. Uploading securely
              </div>
              <div className={`step-pill ${analysisStep >= 2 ? 'active' : ''}`}>
                2. Reading medicines &amp; condition
              </div>
              <div className={`step-pill ${analysisStep >= 3 ? 'active' : ''}`}>
                3. Matching live inventory &amp; safety
              </div>
            </div>
          </div>
        )}

        {/* ─── STAGE 1: UPLOAD FORM ─── */}
        {!uploading && !resultData && (
          <>
            <div className="upload-options-bar">
              <div className="language-toggle">
                <label htmlFor="rx-language">AI Overview Language:</label>
                <select
                  id="rx-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="en">English</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                </select>
              </div>
            </div>

            <div className="upload-area">
              {!selectedFile ? (
                <label htmlFor="file-input" className="file-drop-zone">
                  <FaUpload className="upload-icon" />
                  <h3>Click to upload or drag and drop</h3>
                  <p>JPG, PNG or PDF (Max 5MB)</p>
                  <input
                    id="file-input"
                    type="file"
                    accept="image/jpeg,image/jpg,image/png,application/pdf"
                    onChange={handleFileSelect}
                    style={{ display: 'none' }}
                  />
                </label>
              ) : (
                <div className="file-preview">
                  <button className="remove-file-btn" onClick={handleRemoveFile} title="Remove file">
                    <FaTimes />
                  </button>

                  {preview ? (
                    <img src={preview} alt="Prescription preview" className="preview-image" />
                  ) : (
                    <div className="pdf-preview">
                      <FaFilePdf className="pdf-icon" />
                      <p>{selectedFile.name}</p>
                    </div>
                  )}

                  <div className="file-info">
                    <p className="file-name">{selectedFile.name}</p>
                    <p className="file-size">{(selectedFile.size / 1024).toFixed(2)} KB</p>
                  </div>
                </div>
              )}
            </div>

            <div className="patient-notes-box">
              <label htmlFor="user-notes">
                Optional: Known Allergies or Current Medications (for AI safety check)
              </label>
              <textarea
                id="user-notes"
                rows={2}
                placeholder="e.g., Allergic to Penicillin / Sulfa drugs, currently taking Metformin..."
                value={userNotes}
                onChange={(e) => setUserNotes(e.target.value)}
                maxLength={500}
              />
            </div>

            {error && (
              <div className="error-message">
                <p>{error}</p>
              </div>
            )}

            <div className="upload-actions">
              <button className="cancel-btn" onClick={() => navigate('/')} disabled={uploading}>
                Cancel
              </button>
              <button
                className="upload-submit-btn"
                onClick={handleUpload}
                disabled={!selectedFile || uploading}
              >
                Analyze &amp; Match Medicines
              </button>
            </div>

            <div className="upload-instructions">
              <h3>Instructions for a valid prescription</h3>
              <ul>
                <li>Prescription should be clear and readable</li>
                <li>Include doctor&apos;s name, date, and signature</li>
                <li>Prescription should not be older than 6 months</li>
                <li>Ensure all medicine names and strengths are visible</li>
              </ul>
            </div>
          </>
        )}

        {/* ─── STAGE 3: AI ANALYSIS & AUTO-CART RESULTS ─── */}
        {!uploading && resultData && (
          <div className="rx-results-layout">
            {/* Top Action Bar */}
            <div className="rx-results-topbar">
              <div className="rx-id-tag">
                <FaCheckCircle className="rx-ok-icon" />
                <span>
                  Prescription #{resultData.prescriptionId} ({resultData.file?.originalName})
                </span>
                {resultData.fromCache && <span className="rx-badge badge-blue">Cached Analysis</span>}
              </div>
              <div className="rx-topbar-actions">
                <button type="button" className="rx-secondary-btn" onClick={() => window.print()}>
                  <FaPrint /> Print Summary
                </button>
                <button type="button" className="rx-secondary-btn" onClick={handleResetToUpload}>
                  Upload Another
                </button>
              </div>
            </div>

            {/* AI Fallback Notice */}
            {resultData.aiFallback && (
              <div className="rx-alert-box alert-warning">
                <FaExclamationTriangle />
                <div>
                  <strong>Saved for Manual Pharmacist Review</strong>
                  <p>{resultData.aiError}</p>
                </div>
              </div>
            )}

            {/* Validity & Metadata Warnings */}
            {analysis && (
              <div
                className={`rx-metadata-banner ${
                  analysis.isValidPrescription ? 'valid' : 'flagged'
                }`}
              >
                <div className="rx-meta-grid">
                  <div>
                    <span className="meta-label">Doctor</span>
                    <strong>{analysis.metadata?.doctorName || 'Not clearly visible'}</strong>
                  </div>
                  <div>
                    <span className="meta-label">Clinic / Hospital</span>
                    <strong>{analysis.metadata?.clinicName || 'Not specified'}</strong>
                  </div>
                  <div>
                    <span className="meta-label">Prescription Date</span>
                    <strong>{analysis.metadata?.prescriptionDate || 'Not clearly visible'}</strong>
                  </div>
                </div>
                {analysis.validationIssues && analysis.validationIssues.length > 0 && (
                  <div className="rx-validation-issues">
                    <FaExclamationTriangle />
                    <ul>
                      {analysis.validationIssues.map((issue, idx) => (
                        <li key={idx}>{issue}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* 1. AI DISEASE OVERVIEW CARD */}
            {overview && (
              <section className="rx-card disease-overview-card">
                <div className="rx-card-header">
                  <div className="rx-card-title">
                    <FaStethoscope className="card-icon-blue" />
                    <h2>AI Health &amp; Condition Overview</h2>
                  </div>
                  <button
                    type="button"
                    className="ask-ai-btn"
                    onClick={() => setIsChatOpen(true)}
                  >
                    <FaRobot /> Ask HealthMeds AI
                  </button>
                </div>

                {overview.possibleConditions && overview.possibleConditions.length > 0 && (
                  <div className="condition-pills">
                    <span className="pills-label">Possible Indications:</span>
                    {overview.possibleConditions.map((cond, idx) => (
                      <span key={idx} className="condition-pill">
                        {cond}
                      </span>
                    ))}
                  </div>
                )}

                <p className="overview-summary">{overview.patientFriendlySummary}</p>
                {overview.howMedicinesHelp && (
                  <p className="overview-how-help">
                    <strong>How this regimen helps:</strong> {overview.howMedicinesHelp}
                  </p>
                )}

                <div className="overview-columns">
                  {overview.selfCareTips && overview.selfCareTips.length > 0 && (
                    <div className="overview-subbox tips-box">
                      <h4>Supportive Care Tips</h4>
                      <ul>
                        {overview.selfCareTips.map((tip, i) => (
                          <li key={i}>{tip}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {overview.whenToSeekUrgentCare && overview.whenToSeekUrgentCare.length > 0 && (
                    <div className="overview-subbox urgent-box">
                      <h4>When to Seek Urgent Care</h4>
                      <ul>
                        {overview.whenToSeekUrgentCare.map((flag, i) => (
                          <li key={i}>{flag}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="medical-disclaimer">
                  <FaShieldAlt />
                  <span>
                    {overview.disclaimer ||
                      'This AI overview is for informational purposes only and is not a medical diagnosis. Always follow your doctor’s or pharmacist’s guidance.'}
                  </span>
                </div>
              </section>
            )}

            {/* 2. SAFETY & INTERACTION ALERTS */}
            {hasSafetyAlerts && (
              <section className="rx-card safety-card">
                <div className="rx-card-title">
                  <FaExclamationTriangle className="card-icon-amber" />
                  <h3>Safety &amp; Interaction Alerts</h3>
                </div>
                <ul className="safety-list">
                  {safety.allergyAlerts?.map((a, i) => (
                    <li key={`allergy-${i}`} className="safety-high">
                      <strong>Allergy / Note Alert:</strong> {a}
                    </li>
                  ))}
                  {safety.duplicateIngredients?.map((d, i) => (
                    <li key={`dup-${i}`}>
                      <strong>Duplicate Ingredient:</strong> {d}
                    </li>
                  ))}
                  {safety.potentialInteractions?.map((p, i) => (
                    <li key={`int-${i}`}>
                      <strong>Interaction Caution:</strong> {p}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* 3. EXTRACTED MEDICINES & SMART CART BUILDER */}
            <section className="rx-card medicines-cart-card">
              <div className="rx-card-header">
                <div className="rx-card-title">
                  <FaPills className="card-icon-green" />
                  <h2>Medicines Found &amp; Cart Match ({resultData.matchedItems?.length || 0})</h2>
                </div>
                {selectedEntries.length > 0 && (
                  <span className="selected-subtotal">
                    Selected Total: <strong>₹{selectedSubtotal.toFixed(2)}</strong>
                  </span>
                )}
              </div>

              {(!resultData.matchedItems || resultData.matchedItems.length === 0) &&
              (!resultData.unmatchedItems || resultData.unmatchedItems.length === 0) ? (
                <p className="empty-meds-note">
                  No medicines could be extracted automatically. Our pharmacist will review your uploaded file.
                </p>
              ) : (
                <>
                  <div className="matched-meds-list">
                    {(resultData.matchedItems || []).map((item) => {
                      const sel = selectedItems[item.itemKey] || {
                        checked: false,
                        quantity: 1,
                        product: item.product,
                      };
                      const p = item.product;
                      const isGeneric = item.matchType === 'generic_equivalent';

                      return (
                        <div
                          key={item.itemKey}
                          className={`matched-med-row ${sel.checked ? 'is-selected' : ''} ${
                            !item.inStock ? 'is-oos' : ''
                          }`}
                        >
                          <div className="med-check-col">
                            <input
                              type="checkbox"
                              checked={Boolean(sel.checked)}
                              disabled={!item.inStock}
                              onChange={() => toggleItemChecked(item.itemKey)}
                              aria-label={`Select ${p.name}`}
                            />
                          </div>

                          <img
                            src={p.image || 'https://placehold.co/72'}
                            alt={p.name}
                            className="med-thumb"
                            onError={(e) => {
                              e.target.src = 'https://placehold.co/72';
                            }}
                          />

                          <div className="med-info-col">
                            <div className="med-badges-row">
                              {isGeneric ? (
                                <span className="rx-badge badge-amber">
                                  Generic Substitute — Confirm with Pharmacist
                                </span>
                              ) : (
                                <span className="rx-badge badge-green">Exact Catalog Match</span>
                              )}
                              {p.rx_required && <span className="rx-badge badge-purple">Rx Required</span>}
                              {renderConfidenceBadge(item.extracted?.readConfidence)}
                            </div>

                            <h3>{p.name}</h3>
                            <p className="med-rx-line">
                              <strong>Rx read:</strong> {item.extracted?.rawName}
                              {item.extracted?.strength ? ` (${item.extracted.strength})` : ''} —{' '}
                              <span>{item.extracted?.frequency}</span>
                              {item.extracted?.durationDays > 0
                                ? ` • ${item.extracted.durationDays} days`
                                : ''}
                            </p>
                            <p className="med-mfg">
                              {p.manufacturer} • {item.inStock ? `In Stock (${p.units_available} left)` : 'Out of Stock'}
                            </p>

                            {/* Out-of-stock alternatives */}
                            {!item.inStock && item.alternatives && item.alternatives.length > 0 && (
                              <div className="oos-alternatives">
                                <span>In-stock alternatives:</span>
                                {item.alternatives.map((alt) => (
                                  <button
                                    key={alt.id}
                                    type="button"
                                    className="alt-add-btn"
                                    onClick={() => handleAddAlternative(alt)}
                                  >
                                    + {alt.name} (₹{Number(alt.price).toFixed(0)})
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="med-price-qty-col">
                            <div className="med-price-group">
                              <span className="med-price">₹{Number(p.price).toFixed(2)}</span>
                              {p.original_price && Number(p.original_price) > Number(p.price) && (
                                <span className="med-mrp">₹{Number(p.original_price).toFixed(2)}</span>
                              )}
                            </div>

                            {item.inStock && (
                              <div className="rx-qty-control">
                                <button
                                  type="button"
                                  onClick={() => updateItemQuantity(item.itemKey, -1)}
                                  aria-label="Decrease quantity"
                                >
                                  <FaMinus />
                                </button>
                                <span>{sel.quantity}</span>
                                <button
                                  type="button"
                                  onClick={() => updateItemQuantity(item.itemKey, 1)}
                                  aria-label="Increase quantity"
                                >
                                  <FaPlus />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Unmatched Items */}
                  {resultData.unmatchedItems && resultData.unmatchedItems.length > 0 && (
                    <div className="unmatched-section">
                      <h4>Not Found in Catalog ({resultData.unmatchedItems.length})</h4>
                      <p className="unmatched-hint">
                        These prescribed medicines are not currently listed in our online catalog. Our pharmacist can still help source them when you place your order.
                      </p>
                      <ul>
                        {resultData.unmatchedItems.map((u) => (
                          <li key={u.itemKey}>
                            <strong>{u.extracted?.rawName}</strong>{' '}
                            {u.extracted?.genericName ? `(${u.extracted.genericName})` : ''} —{' '}
                            {u.extracted?.frequency}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Add to Cart Footer */}
                  {addedFeedback && (
                    <div className="cart-added-toast">
                      <FaCheckCircle /> Medicines added to your cart and Prescription #RX-{resultData.prescriptionId} attached!
                    </div>
                  )}

                  <div className="rx-cart-cta-row">
                    <button
                      type="button"
                      className="rx-add-cart-btn"
                      disabled={selectedEntries.length === 0}
                      onClick={() => handleAddSelectedToCart(false)}
                    >
                      <FaShoppingCart /> Add Selected to Cart ({selectedEntries.length})
                    </button>
                    <button
                      type="button"
                      className="rx-checkout-btn"
                      disabled={selectedEntries.length === 0}
                      onClick={() => handleAddSelectedToCart(true)}
                    >
                      Add &amp; Go to Cart →
                    </button>
                  </div>
                </>
              )}
            </section>

            {/* 4. VISUAL DAILY DOSAGE TIMETABLE */}
            {analysis?.medicines && analysis.medicines.length > 0 && (
              <section className="rx-card dosage-timetable-card">
                <div className="rx-card-title">
                  <FaClock className="card-icon-blue" />
                  <h3>Daily Pill Schedule</h3>
                </div>
                <div className="timetable-wrapper">
                  <table className="dosage-timetable">
                    <thead>
                      <tr>
                        <th>Medicine</th>
                        <th>
                          <FaSun /> Morning
                        </th>
                        <th>
                          <FaCloudSun /> Afternoon
                        </th>
                        <th>
                          <FaMoon /> Night
                        </th>
                        <th>Food &amp; Duration</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.medicines.map((med, idx) => (
                        <tr key={idx}>
                          <td>
                            <strong>{med.rawName}</strong>
                            <div className="med-purpose">{med.purpose}</div>
                          </td>
                          <td>{med.timingSlots?.morning ? '✓ Yes' : '—'}</td>
                          <td>{med.timingSlots?.afternoon ? '✓ Yes' : '—'}</td>
                          <td>{med.timingSlots?.night ? '✓ Yes' : '—'}</td>
                          <td>
                            {med.timingSlots?.withFood || 'As directed'}
                            {med.durationDays > 0 ? ` • ${med.durationDays} days` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* 5. RAG KNOWLEDGE SOURCES */}
            {resultData.ragSources && resultData.ragSources.length > 0 && (
              <section className="rx-card rag-sources-card">
                <h4>HealthMeds Knowledge Base References</h4>
                <div className="rag-chips">
                  {resultData.ragSources.map((src, i) => (
                    <div key={i} className="rag-chip">
                      <strong>{src.name}</strong>
                      <span>{src.excerpt}...</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {isChatOpen && (
        <Chatbot
          onClose={() => setIsChatOpen(false)}
          initialQuery={buildChatInitialQuery()}
        />
      )}
    </div>
  );
};

export default PrescriptionUploadPage;
