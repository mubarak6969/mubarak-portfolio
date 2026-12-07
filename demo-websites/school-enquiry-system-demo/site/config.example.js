/*
 * Configuration template. Copy this file to config.js (or edit config.js directly)
 * and fill in the values. Everything in this file is PUBLIC: it is served to every
 * visitor. Never put passwords, API keys or private email lists here.
 *
 * The owner's notification email address is NOT configured here. It lives in the
 * Apps Script project's Script Properties (see docs/GOOGLE-SETUP.md).
 */
window.ENQUIRY_CONFIG = {
  // The Apps Script web app URL from Deploy > Manage deployments. Looks like:
  //   https://script.google.com/macros/s/AKfycb...YOUR_DEPLOYMENT_ID.../exec
  // Leave empty ('') until you have deployed: the page then says it is not connected.
  ENDPOINT_URL: 'PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE',

  // How long to wait for the backend before telling the visitor the result is unconfirmed.
  REQUEST_TIMEOUT_MS: 20000,

  // Shown when a submission cannot be confirmed. All optional; leave '' to omit a line.
  // Use real details for a real school. These placeholders are intentionally fictional.
  FALLBACK: {
    phoneDisplay: '+91 00000 00000 (sample)',
    phoneTel: '',            // digits with country code, e.g. '919876543210' (enables a call link)
    whatsapp: '',            // digits with country code (enables a WhatsApp link)
    email: 'office@example.com'
  }
};
