// backend/services/whatsapp.js

const WHATSAPP_BOT_URL = process.env.WHATSAPP_BOT_URL;
// example: https://xxxxx.ngrok-free.app/send

async function sendOrderWhatsApp(order) {
  if (!WHATSAPP_BOT_URL) {
    throw new Error("WHATSAPP_BOT_URL not set");
  }

  const res = await fetch(WHATSAPP_BOT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(order),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || "Connection Closed");
  }

  return data;
}

module.exports = { sendOrderWhatsApp };
