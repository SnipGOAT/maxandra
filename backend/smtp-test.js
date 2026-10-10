/**
 * SMTP test for MAXandra 2FA recovery emails.
 * Usage: node smtp-test.js [recipient@example.com]
 * Reads MAIL_* from root .env (or backend/.env).
 */
require('dotenv').config({ path: ['.env', '../.env'] })

const nodemailer = require('nodemailer')

async function main() {
  const { MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASS, MAIL_FROM } = process.env
  console.log('--- config ---')
  console.log('MAIL_HOST:', MAIL_HOST || '(not set)')
  console.log('MAIL_PORT:', MAIL_PORT || '(not set)')
  console.log('MAIL_USER:', MAIL_USER || '(not set)')
  console.log('MAIL_PASS:', MAIL_PASS ? '***' + MAIL_PASS.slice(-4) : '(not set)')
  console.log('MAIL_FROM:', MAIL_FROM || '(not set)')

  if (!MAIL_HOST || !MAIL_PORT) {
    console.error('\nFAIL: fill MAIL_HOST and MAIL_PORT in .env first')
    process.exit(1)
  }

  const port = Number(MAIL_PORT)
  const transporter = nodemailer.createTransport({
    host: MAIL_HOST,
    port,
    secure: port === 465,
    auth: MAIL_USER ? { user: MAIL_USER, pass: MAIL_PASS } : undefined,
    tls: { rejectUnauthorized: false },
  })

  console.log('\n--- verifying connection ---')
  try {
    await transporter.verify()
    console.log('PASS: SMTP connection verified')
  } catch (e) {
    console.error('FAIL verify:', e.code || '', e.message)
    if (e.code === 'EAUTH') console.error('  -> authentication failed: check MAIL_USER / MAIL_PASS (use an APP password, not the mailbox password)')
    if (e.code === 'ETIMEDOUT' || e.code === 'ECONNREFUSED') console.error('  -> port blocked or wrong: try 465 (SSL) or 587 (STARTTLS)')
    if (e.command === 'CONN') console.error('  -> host unreachable:', MAIL_HOST)
    process.exit(1)
  }

  const to = process.argv[2] || MAIL_USER
  console.log(`\n--- sending test email to ${to} ---`)
  try {
    const info = await transporter.sendMail({
      from: MAIL_FROM || `MAXandra <${MAIL_USER}>`,
      to,
      subject: 'MAXandra — SMTP test',
      html: `<div style="font-family:sans-serif"><h2>SMTP работает</h2><p>Письма для сброса 2FA будут доставляться на этот адрес.</p></div>`,
    })
    console.log('PASS: email sent, messageId:', info.messageId)
    console.log('Check inbox (and spam folder) of', to)
  } catch (e) {
    console.error('FAIL send:', e.code || '', e.message)
    process.exit(1)
  }
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
