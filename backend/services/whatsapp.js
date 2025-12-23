import fetch from "node-fetch";

const WHATSAPP_BOT_URL = "https://YOUR_NGROK_URL/send";

export async function sendOrderWhatsApp(order) {
  const res = await fetch(WHATSAPP_BOT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(order),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Connection Closed");

  return data;
}
