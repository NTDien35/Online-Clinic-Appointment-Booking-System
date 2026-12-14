'use strict';

// S4.1 Symptom → specialty lookup. Keywords are matched as whole words against the
// accent-free search text, so "Đau ngực" finds Cardiology. Very short or ambiguous
// Vietnamese words (e.g. "tim", which also means "search") are deliberately left out.

const { normalizeText } = require('../utils/validate');

const KEYWORDS = {
  'General Medicine': [
    'fever', 'cough', 'cold', 'flu', 'headache', 'tired', 'fatigue', 'stomach ache', 'check up', 'checkup', 'sore throat',
    'sốt', 'ho', 'cảm', 'cảm cúm', 'cúm', 'đau đầu', 'mệt mỏi', 'đau bụng', 'khám tổng quát', 'khám sức khỏe', 'đau họng', 'viêm họng',
  ],
  Pediatrics: [
    'child', 'children', 'kid', 'baby', 'infant', 'vaccination', 'vaccine',
    'trẻ em', 'trẻ nhỏ', 'trẻ sơ sinh', 'em bé', 'tiêm chủng', 'tiêm phòng',
  ],
  Dermatology: [
    'acne', 'rash', 'itchy', 'itching', 'eczema', 'skin', 'allergy', 'hives',
    'mụn', 'mụn trứng cá', 'phát ban', 'ngứa', 'chàm', 'nổi mề đay', 'dị ứng', 'da liễu',
  ],
  Cardiology: [
    'chest pain', 'palpitations', 'heart', 'high blood pressure', 'hypertension', 'shortness of breath',
    'đau ngực', 'hồi hộp', 'tim đập nhanh', 'huyết áp cao', 'tăng huyết áp', 'khó thở', 'tim mạch',
  ],
  'Obstetrics & Gynecology': [
    'pregnant', 'pregnancy', 'prenatal', 'period', 'menstrual',
    'mang thai', 'có thai', 'khám thai', 'kinh nguyệt', 'phụ khoa', 'sản khoa',
  ],
  'Ear, Nose & Throat': [
    'ear', 'earache', 'nose', 'throat', 'sore throat', 'sinus', 'sinusitis', 'stuffy nose',
    'đau tai', 'ù tai', 'nghẹt mũi', 'sổ mũi', 'đau họng', 'viêm họng', 'viêm xoang', 'tai mũi họng',
  ],
  Dentistry: [
    'toothache', 'tooth', 'teeth', 'gum', 'bleeding gums', 'dental',
    'đau răng', 'sâu răng', 'nhổ răng', 'chảy máu chân răng', 'nha khoa',
  ],
  Ophthalmology: [
    'eye', 'eyes', 'blurred vision', 'vision', 'red eye',
    'đau mắt', 'mờ mắt', 'đau mắt đỏ', 'cận thị', 'khám mắt',
  ],
};

function seedSymptomKeywords(db) {
  const specialty = db.prepare('SELECT id FROM specialties WHERE name = ?');
  const insert = db.prepare('INSERT OR IGNORE INTO symptom_keywords (keyword, specialty_id) VALUES (?, ?)');
  for (const [name, words] of Object.entries(KEYWORDS)) {
    const row = specialty.get(name);
    if (!row) continue;
    for (const w of words) insert.run(normalizeText(w), row.id);
  }
}

/**
 * Specialties whose symptom keywords appear (as whole words) in the query.
 * Returns [{ specialtyId, keyword }].
 */
function matchSymptoms(db, normalizedQuery) {
  if (!normalizedQuery) return [];
  const padded = ` ${normalizedQuery.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `;
  const rows = db.prepare('SELECT keyword, specialty_id FROM symptom_keywords').all();
  return rows
    .filter((r) => padded.includes(` ${r.keyword} `))
    .map((r) => ({ specialtyId: r.specialty_id, keyword: r.keyword }));
}

module.exports = { KEYWORDS, seedSymptomKeywords, matchSymptoms };
