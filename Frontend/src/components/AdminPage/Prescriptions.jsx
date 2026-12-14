import React, { useState, useEffect } from 'react';
import { FaFileMedical, FaCheckCircle, FaTimesCircle, FaEye, FaSearch } from 'react-icons/fa';
import './Prescriptions.css';

const API = import.meta.env.VITE_API_URL;

const Prescriptions = () => {
  const [prescriptions, setPrescriptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [selectedRx, setSelectedRx] = useState(null);
  const [pharmacistNotes, setPharmacistNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchPrescriptions = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/api/admin/prescriptions`);
      if (res.ok) {
        const data = await res.json();
        setPrescriptions(data);
      }
    } catch (err) {
      console.error('Error loading prescriptions:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPrescriptions();
  }, []);

  const openModal = (rx) => {
    setSelectedRx(rx);
    setPharmacistNotes(rx.pharmacist_notes || '');
  };

  const handleReview = async (status) => {
    if (!selectedRx) return;
    try {
      setSaving(true);
      const res = await fetch(`${API}/api/admin/prescriptions/${selectedRx.id}/review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, pharmacistNotes }),
      });

      if (res.ok) {
        setPrescriptions((prev) =>
          prev.map((p) =>
            p.id === selectedRx.id
              ? { ...p, status, pharmacist_notes: pharmacistNotes }
              : p
          )
        );
        setSelectedRx(null);
      } else {
        alert('Failed to update prescription review.');
      }
    } catch (err) {
      console.error('Review error:', err);
      alert('Server error while updating prescription.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = prescriptions.filter((rx) => {
    const matchesStatus = statusFilter === 'All' || rx.status === statusFilter;
    const term = searchTerm.toLowerCase();
    const matchesSearch =
      !term ||
      String(rx.id).includes(term) ||
      (rx.original_name || '').toLowerCase().includes(term) ||
      (rx.customer_name || '').toLowerCase().includes(term) ||
      (rx.doctor_name || '').toLowerCase().includes(term);
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="admin-rx-container">
      <div className="admin-rx-header">
        <h1><FaFileMedical /> Prescription Verification</h1>
        <p>Review AI-parsed prescriptions, inspect original files, and approve Rx orders.</p>
      </div>

      <div className="admin-rx-card">
        <div className="admin-rx-toolbar">
          <div className="admin-rx-search">
            <FaSearch />
            <input
              type="text"
              placeholder="Search by Rx ID, customer, doctor, file..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="admin-rx-filter"
          >
            <option value="All">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="flagged">Flagged</option>
            <option value="pending_manual_review">Manual Review</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        {loading ? (
          <p>Loading prescriptions...</p>
        ) : filtered.length === 0 ? (
          <p>No prescriptions found.</p>
        ) : (
          <div className="admin-rx-table-wrap">
            <table className="admin-rx-table">
              <thead>
                <tr>
                  <th>Rx ID</th>
                  <th>Customer</th>
                  <th>Doctor / File</th>
                  <th>AI Conditions</th>
                  <th>Medicines</th>
                  <th>Linked Order</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((rx) => {
                  const conditions = rx.disease_overview?.possibleConditions || [];
                  const meds = Array.isArray(rx.extracted_medicines) ? rx.extracted_medicines : [];
                  return (
                    <tr key={rx.id}>
                      <td><strong>#RX-{rx.id}</strong></td>
                      <td>
                        <div>{rx.customer_name || 'Guest Upload'}</div>
                        <small>{rx.customer_email || rx.customer_phone || ''}</small>
                      </td>
                      <td>
                        <div>{rx.doctor_name || 'Unknown Doctor'}</div>
                        <small>{rx.original_name}</small>
                      </td>
                      <td>{conditions.length > 0 ? conditions.join(', ') : '—'}</td>
                      <td>{meds.length} item(s)</td>
                      <td>{rx.linked_order_id ? `#ORD-${rx.linked_order_id}` : '—'}</td>
                      <td>
                        <span className={`rx-admin-badge status-${rx.status || 'pending'}`}>
                          {(rx.status || 'pending').replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td>
                        <button className="rx-review-btn" onClick={() => openModal(rx)}>
                          <FaEye /> Review
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedRx && (
        <div className="rx-modal-overlay" onClick={() => setSelectedRx(null)}>
          <div className="rx-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="rx-modal-header">
              <h2>Review Prescription #RX-{selectedRx.id}</h2>
              <button className="rx-modal-close" onClick={() => setSelectedRx(null)}>×</button>
            </div>

            <div className="rx-modal-body">
              <div className="rx-modal-preview">
                {selectedRx.mime_type === 'application/pdf' ? (
                  <iframe
                    src={`${API}/api/admin/prescriptions/${selectedRx.id}/file`}
                    title="Prescription PDF"
                    className="rx-file-frame"
                  />
                ) : (
                  <img
                    src={`${API}/api/admin/prescriptions/${selectedRx.id}/file`}
                    alt="Uploaded Prescription"
                    className="rx-file-img"
                  />
                )}
              </div>

              <div className="rx-modal-details">
                <h4>Extracted Medicines</h4>
                {Array.isArray(selectedRx.extracted_medicines) &&
                selectedRx.extracted_medicines.length > 0 ? (
                  <ul className="rx-extracted-list">
                    {selectedRx.extracted_medicines.map((m, i) => (
                      <li key={i}>
                        <strong>{m.rawName}</strong> ({m.genericName}) — {m.frequency}
                        {m.durationDays > 0 ? `, ${m.durationDays}d` : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No medicines extracted automatically.</p>
                )}

                {selectedRx.disease_overview?.patientFriendlySummary && (
                  <>
                    <h4>AI Condition Summary</h4>
                    <p className="rx-modal-summary">
                      {selectedRx.disease_overview.patientFriendlySummary}
                    </p>
                  </>
                )}

                <label className="rx-notes-label">Pharmacist Notes</label>
                <textarea
                  rows={3}
                  value={pharmacistNotes}
                  onChange={(e) => setPharmacistNotes(e.target.value)}
                  placeholder="Add verification notes or reason for rejection..."
                />

                <div className="rx-modal-actions">
                  <button
                    className="rx-approve-btn"
                    disabled={saving}
                    onClick={() => handleReview('verified')}
                  >
                    <FaCheckCircle /> Approve Prescription
                  </button>
                  <button
                    className="rx-reject-btn"
                    disabled={saving}
                    onClick={() => handleReview('rejected')}
                  >
                    <FaTimesCircle /> Reject
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Prescriptions;
