'use strict';

const express = require('express');

module.exports = function specialtiesRoutes(db) {
  const router = express.Router();

  router.get('/', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT sp.id, sp.name,
           (SELECT COUNT(*) FROM services s WHERE s.specialty_id = sp.id AND s.status = 'active') AS service_count,
           (SELECT COUNT(*) FROM doctors d WHERE d.specialty_id = sp.id) AS doctor_count
         FROM specialties sp ORDER BY sp.name`,
      )
      .all();
    res.json({
      specialties: rows.map((r) => ({
        id: r.id,
        name: r.name,
        serviceCount: r.service_count,
        doctorCount: r.doctor_count,
      })),
    });
  });

  return router;
};
