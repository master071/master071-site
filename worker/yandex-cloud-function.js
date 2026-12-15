import nodemailer from "nodemailer";

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "https://master071.ru,https://www.master071.ru")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function corsHeaders(origin) {
  const allowOrigin = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0] || "*";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Content-Type": "application/json; charset=utf-8"
  };
}

function clean(val, max = 300) {
  return String(val || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function formatMessage(lead) {
  const lines = [
    `Новая заявка с сайта Мастер71`,
    `Имя: ${lead.name}`,
    `Телефон: ${lead.phone}`,
    `Услуга: ${lead.service}`,
    `Населённый пункт: ${lead.location || "не указан"}`,
    `Площадь / объём: ${lead.volume || "не указан"}`
  ];
  if (lead.calcSummary) lines.push(`Калькулятор: ${lead.calcSummary}`);
  if (lead.comment) lines.push(`Комментарий: ${lead.comment}`);
  if (lead.source) lines.push(`Страница: ${lead.source}`);
  return lines.join("\n");
}

async function sendVkMessage(token, peerId, text) {
  if (!token || !peerId) return { skipped: true };
  const randomId = Math.floor(Date.now() % 2147483647) + Math.floor(Math.random() * 10000);
  const body = new URLSearchParams({
    peer_id: String(peerId),
    random_id: String(randomId),
    message: text,
    access_token: token,
    v: "5.199"
  });
  const res = await fetch("https://api.vk.com/method/messages.send", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  const json = await res.json();
  if (json.error) throw new Error(`VK API ${json.error.error_code}: ${json.error.error_msg}`);
  return { ok: true, id: json.response };
}

async function sendTelegram(token, chatId, text) {
  if (!token || !chatId) return { skipped: true };
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true
    })
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`Telegram API: ${json.description || res.status}`);
  return { ok: true, messageId: json.result?.message_id };
}

async function sendYandexEmail(text, lead) {
  const user = process.env.YANDEX_SMTP_USER;
  const pass = process.env.YANDEX_SMTP_PASS;
  const to = process.env.YANDEX_TO_EMAIL || user;
  if (!user || !pass || !to) return { skipped: true };

  const transporter = nodemailer.createTransport({
    host: "smtp.yandex.ru",
    port: 465,
    secure: true,
    auth: { user, pass }
  });

  const info = await transporter.sendMail({
    from: `"Мастер71 Заявки" <${user}>`,
    to,
    subject: `Заявка с сайта: ${lead.service} — ${lead.phone}`,
    text
  });
  return { ok: true, messageId: info.messageId };
}

export async function handler(event) {
  const origin = event.headers?.origin || event.headers?.Origin || "";
  const headers = corsHeaders(origin);

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: "Method Not Allowed" }) };
  }

  let data;
  try {
    data = typeof event.body === "string" ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: "Invalid JSON" }) };
  }

  if (data.website) {
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
  }

  const lead = {
    name: clean(data.name, 80),
    phone: clean(data.phone, 24),
    service: clean(data.service, 100),
    location: clean(data.location, 100),
    volume: clean(data.volume, 60),
    comment: clean(data.comment, 1200),
    calcSummary: clean(data.calcSummary, 240),
    source: clean(data.source, 120)
  };

  const digits = lead.phone.replace(/\D/g, "");
  if (!lead.name || digits.length < 10 || digits.length > 15 || !lead.service) {
    return { statusCode: 422, headers, body: JSON.stringify({ ok: false, error: "Проверьте обязательные поля" }) };
  }

  const message = formatMessage(lead);

  const tasks = {
    vkCommunity: sendVkMessage(process.env.VK_COMMUNITY_TOKEN, process.env.VK_COMMUNITY_PEER_ID, message),
    vkPersonal: sendVkMessage(process.env.VK_PERSONAL_TOKEN || process.env.VK_COMMUNITY_TOKEN, process.env.VK_PERSONAL_USER_ID, message),
    yandexEmail: sendYandexEmail(message, lead),
    telegram: sendTelegram(process.env.TG_BOT_TOKEN, process.env.TG_CHAT_ID, message)
  };

  const keys = Object.keys(tasks);
  const settled = await Promise.allSettled(Object.values(tasks));
  const summary = {};
  let deliveredCount = 0;

  settled.forEach((res, idx) => {
    const channel = keys[idx];
    if (res.status === "fulfilled") {
      if (res.value?.skipped) summary[channel] = "skipped";
      else {
        summary[channel] = "sent";
        deliveredCount += 1;
      }
    } else {
      summary[channel] = "failed";
      console.error(`[${channel}]`, res.reason?.message || res.reason);
    }
  });

  if (deliveredCount === 0) {
    return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: "No channel delivered", channels: summary }) };
  }

  return { statusCode: 200, headers, body: JSON.stringify({ ok: true, channels: summary }) };
}
