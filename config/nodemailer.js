import nodemailer from "nodemailer";
import { EMAIL_PASSWORD, EMAIL_USER } from "./env.js";

export const accountEmail = EMAIL_USER;

export const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 587,
  secure: false,
  auth: {
    user: accountEmail,
    pass: EMAIL_PASSWORD,
  },
});

// Verify SMTP only when explicitly requested. This avoids blocking startup on external mail availability.
if (process.env.SMTP_VERIFY === "true") {
  transporter.verify()
    .then(() => console.log("Nodemailer transporter verified"))
    .catch((err) => console.warn("Nodemailer verification failed:", err));
}