"use strict";

// One place that decides how the mail transport is built. Port 465 uses TLS from the start (secure: true).
// Port 587 (and any other port) starts plain and upgrades with STARTTLS (secure: false). Passwords are never logged.
function smtpTransportOptions(config) {
  const port = Number(config.SMTP_PORT) || 465;
  return {
    host: config.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

// Returns { send(mailOptions) }, or null when SMTP is not fully set up.
function createMailer(config, nodemailer = require("nodemailer")) {
  if (!(config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASS)) return null;
  const transport = nodemailer.createTransport(smtpTransportOptions(config));
  return { send: (m) => transport.sendMail(m) };
}

module.exports = { smtpTransportOptions, createMailer };
