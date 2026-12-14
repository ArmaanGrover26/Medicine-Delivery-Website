import React from 'react';
import { useNavigate } from 'react-router-dom';
import './PrescriptionUpload.css';
import { FaUpload } from 'react-icons/fa';
import { BsFileEarmarkMedicalFill } from 'react-icons/bs';

const PrescriptionUpload = () => {
  const navigate = useNavigate();

  return (
    <div className="prescription-container">
      <div className="prescription-left">
        <BsFileEarmarkMedicalFill className="prescription-icon" />
        <h3>Order with AI Prescription Reader</h3>
        <p>Upload your prescription to auto-add medicines to your cart and get an instant Gemini AI health overview.</p>
        <button className="upload-btn" onClick={() => navigate('/upload-prescription')}>
          <FaUpload /> Upload Prescription
        </button>
      </div>
      <div className="prescription-right">
        <h4>How does this work?</h4>
        <ol className="steps-list">
          <li>Upload a photo or PDF of your prescription</li>
          <li>Gemini AI reads your medicines, checks safety &amp; explains the condition</li>
          <li>Review the pre-matched cart items and order in one click</li>
        </ol>
      </div>
    </div>
  );
};

export default PrescriptionUpload;