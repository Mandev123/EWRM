const net = require('node:net');
const tls = require('node:tls');

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST);
}

function isExternalEmailConfigured() {
  return Boolean(process.env.SMTP_HOST || process.env.EMAIL_WEBHOOK_URL);
}

function isExternalSmsConfigured() {
  return Boolean(
    process.env.SMS_WEBHOOK_URL ||
      (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM)
  );
}

/**
 * Minimal zero-dependency SMTP client supporting implicit TLS (465) and STARTTLS (587)
 * plus AUTH LOGIN for Gmail, Outlook, Mailtrap, or custom SMTP relays.
 */
function sendSmtpMail({ to, subject, text }) {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  const from = process.env.SMTP_FROM || user || 'no-reply@ewrm.local';

  return new Promise((resolve, reject) => {
    let socket = secure
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });

    let buffer = '';
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      reject(err);
    };

    const readReply = () =>
      new Promise((res, rej) => {
        const onData = (chunk) => {
          buffer += chunk.toString('utf8');
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (/^\d{3} /.test(line)) {
              socket.off('data', onData);
              socket.off('error', rej);
              const code = Number(line.slice(0, 3));
              if (code >= 400) {
                rej(new Error(`SMTP error ${line}`));
              } else {
                res({ code, line });
              }
              return;
            }
          }
        };
        socket.on('data', onData);
        socket.once('error', rej);
      });

    const cmd = async (line) => {
      socket.write(`${line}\r\n`);
      return readReply();
    };

    const upgradeStartTls = () =>
      new Promise((res, rej) => {
        const tlsSock = tls.connect({ socket, servername: host }, () => {
          socket = tlsSock;
          buffer = '';
          res();
        });
        tlsSock.once('error', rej);
      });

    socket.setTimeout(12000, () => fail(new Error('SMTP connection timed out.')));
    socket.once('error', fail);

    (async () => {
      await readReply(); // 220 greeting
      await cmd(`EHLO ewrm.local`);

      if (!secure && port === 587) {
        try {
          await cmd('STARTTLS');
          await upgradeStartTls();
          await cmd('EHLO ewrm.local');
        } catch {
          // Proceed if server does not advertise STARTTLS on non-TLS relay
        }
      }

      if (user && pass) {
        await cmd('AUTH LOGIN');
        await cmd(Buffer.from(user, 'utf8').toString('base64'));
        await cmd(Buffer.from(pass, 'utf8').toString('base64'));
      }

      await cmd(`MAIL FROM:<${from}>`);
      await cmd(`RCPT TO:<${to}>`);
      await cmd('DATA');

      const message = [
        `From: EWRM Platform <${from}>`,
        `To: <${to}>`,
        `Subject: ${subject}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/plain; charset=utf-8`,
        '',
        text,
        '.'
      ].join('\r\n');

      await cmd(message);
      await cmd('QUIT');
      if (!settled) {
        settled = true;
        socket.end();
        resolve({ sent: true, transport: 'smtp' });
      }
    })().catch(fail);
  });
}

async function sendEmail({ to, subject, text }) {
  if (!to) return { sent: false, transport: 'none' };

  if (isSmtpConfigured()) {
    return sendSmtpMail({ to, subject, text });
  }

  if (process.env.EMAIL_WEBHOOK_URL) {
    const res = await fetch(process.env.EMAIL_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, subject, text })
    });
    if (!res.ok) throw new Error(`Email webhook failed with status ${res.status}`);
    return { sent: true, transport: 'webhook' };
  }

  return { sent: false, transport: 'local_log' };
}

async function sendSms({ to, text }) {
  if (!to) return { sent: false, transport: 'none' };

  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM) {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const params = new URLSearchParams({
      To: to,
      From: process.env.TWILIO_FROM,
      Body: text
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });
    if (!res.ok) throw new Error(`Twilio SMS failed with status ${res.status}`);
    return { sent: true, transport: 'twilio' };
  }

  if (process.env.SMS_WEBHOOK_URL) {
    const res = await fetch(process.env.SMS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, text })
    });
    if (!res.ok) throw new Error(`SMS webhook failed with status ${res.status}`);
    return { sent: true, transport: 'webhook' };
  }

  return { sent: false, transport: 'local_log' };
}

module.exports = {
  isSmtpConfigured,
  isExternalEmailConfigured,
  isExternalSmsConfigured,
  sendEmail,
  sendSms
};
