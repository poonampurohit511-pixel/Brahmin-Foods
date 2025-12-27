const { Resend } = require('resend');

// Initialize Resend with your API key
const resend = new Resend(process.env.RESEND_API_KEY);

const sendOrderEmail = async (order) => {
  // Create the list of items for the email body
  const itemsHtml = order.items.map(item => 
    `<li>${item.name} (x${item.quantity}) - ₹${item.price * item.quantity}</li>`
  ).join('');

  try {
    await resend.emails.send({
      // Until you verify your domain, you MUST use this 'from' address
      from: 'Brahmin Foods <onboarding@resend.dev>', 
      // This is hard-coded to go ONLY to your email
      to: process.env.ADMIN_EMAIL, 
      subject: `New Order! #${order.id}`,
      html: `
        <div style="font-family: sans-serif; padding: 20px; border: 1px solid #1A5D1A;">
          <h2 style="color: #1A5D1A;">New Order Received</h2>
          <p><strong>Customer:</strong> ${order.customer_name}</p>
          <p><strong>Phone:</strong> ${order.phone}</p>
          <p><strong>Address:</strong> ${order.address}</p>
          <hr>
          <h3>Items:</h3>
          <ul>${itemsHtml}</ul>
          <p><strong>Total Price:</strong> ₹${order.total_price}</p>
        </div>
      `
    });
    console.log("✅ Order notification sent to Admin.");
  } catch (err) {
    console.error("❌ Resend Email Failed:", err.message);
  }
};

module.exports = { sendOrderEmail };