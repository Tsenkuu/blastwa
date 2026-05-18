const express = require('express');
const { all, get } = require('../db');

const router = express.Router();

router.get('/', (req, res) => {
  const stats = {
    contacts: get('SELECT COUNT(*) AS total FROM contacts').total,
    optedIn: get("SELECT COUNT(*) AS total FROM contacts WHERE consent_status = 'opted_in'").total,
    campaigns: get('SELECT COUNT(*) AS total FROM campaigns').total,
    sent: get("SELECT COUNT(*) AS total FROM campaign_messages WHERE status = 'sent'").total
  };

  const recentCampaigns = all(
    `SELECT *
     FROM campaigns
     ORDER BY created_at DESC
     LIMIT 5`
  );

  const recentContacts = all(
    `SELECT *
     FROM contacts
     ORDER BY updated_at DESC
     LIMIT 5`
  );

  res.render('dashboard', {
    title: 'Dashboard',
    stats,
    recentCampaigns,
    recentContacts
  });
});

module.exports = router;
