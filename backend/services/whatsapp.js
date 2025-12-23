let sock;

async function initWhatsApp() {
  const baileys = await import("@whiskeysockets/baileys");
  const qrcode = await import("qrcode-terminal");

  const { default: makeWASocket, useMultiFileAuthState } = baileys;

  const { state, saveCreds } = await useMultiFileAuthState("whatsapp-auth");

  sock = makeWASocket({ auth: state });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
  const { qr, connection, lastDisconnect } = update;

  if (qr) {
    console.log("📲 Scan this QR with YOUR WhatsApp");
    qrcode.default.generate(qr, { small: true });
  }

  if (connection === "open") {
    console.log("✅ WhatsApp connected and ready");
  }

  if (connection === "close") {
    const reason = lastDisconnect?.error?.output?.statusCode;
    console.warn("⚠️ WhatsApp connection closed. Reason:", reason);

    // 🔁 Auto-reconnect unless explicitly logged out
    if (reason !== 401) {
      console.log("🔁 Reconnecting WhatsApp...");
      initWhatsApp();
    } else {
      console.error("❌ WhatsApp logged out. QR scan required again.");
    }
  }
});
}

async function sendOrderWhatsApp(order) {
  if (!sock) {
    console.log("⚠️ WhatsApp not ready yet");
    return;
  }

  const adminNumber = "918897925715@s.whatsapp.net"; // YOUR number

  const itemsText = order.items
    .map(
      (i, idx) =>
        `${idx + 1}. ${i.name} × ${i.quantity} — ₹${i.price}`
    )
    .join("\n");

  const message = `
🛒 *NEW PAID ORDER*

🆔 Order ID: ${order.id}

👤 Name: ${order.customer_name}
📞 Phone: ${order.phone}

🏠 Address:
${order.address}

📦 Items:
${itemsText}

💰 Total: ₹${order.total_price}
⚖️ Weight: ${order.weight || "N/A"} kg

🚚 Delivery: ${order.delivery_type}
💳 Payment: ${order.payment_method}

✅ Payment Successful
`;

  await sock.sendMessage(adminNumber, { text: message });
}


module.exports = {
  initWhatsApp,
  sendOrderWhatsApp
};
