/**
 * Cloudflare Worker — альтернативный обработчик заявок Мастер71.
 * Для отправки на Яндекс Почту из Cloudflare Worker используется внешний HTTP Email webhook (например, Resend/Unisender/SMTP-мост),
 * для ВК и Telegram — прямые HTTPS API-запросы без зависимостей.
 */

function clean(val, max = 300) {
  return String(val || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function corsHeaders(origin, allowedList) {
  const allowed = (allowedList || "").split(",").map((s) => s.trim()).filter(Boolean);
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0] || "*";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Content-Type": "application/json; charset=utf-8"
  };
}

function formatMessage(lead) {
  const lines = [
    "Новая заявка с сайта Мастер71",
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
  return { ok: true };
}

async function sendTelegram(token, chatId, text) {
  if (!token || !chatId) return { skipped: true };
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`Telegram API: ${json.description || res.status}`);
  return { ok: true };
}

async function sendEmailWebhook(webhookUrl, authHeader, toEmail, subject, text) {
  if (!webhookUrl) return { skipped: true };
  const headers = { "Content-Type": "application/json" };
  if (authHeader) headers.Authorization = authHeader;
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ to: toEmail, subject, text })
  });
  if (!res.ok) throw new Error(`Email webhook HTTP ${res.status}`);
  return { ok: true };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = corsHeaders(origin, env.ALLOWED_ORIGINS);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), { status: 405, headers });
    }

    let data;
    try {
      data = await request.json();
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), { status: 400, headers });
    }

    if (data.website) return new Response(JSON.stringify({ ok: true }), { status: 200, headers });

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
      return new Response(JSON.stringify({ ok: false, error: "Invalid lead fields" }), { status: 422, headers });
    }

    const message = formatMessage(lead);
    const settled = await Promise.allSettled([
      sendVkMessage(env.VK_COMMUNITY_TOKEN, env.VK_COMMUNITY_PEER_ID, message),
      sendVkMessage(env.VK_PERSONAL_TOKEN || env.VK_COMMUNITY_TOKEN, env.VK_PERSONAL_USER_ID, message),
      sendEmailWebhook(env.EMAIL_WEBHOOK_URL, env.EMAIL_WEBHOOK_AUTH, env.YANDEX_TO_EMAIL, `Заявка: ${lead.service}`, message),
      sendTelegram(env.TG_BOT_TOKEN, env.TG_CHAT_ID, message)
    ]);

    const names = ["vkCommunity", "vkPersonal", "yandexEmail", "telegram"];
    const channels = {};
    let sentCount = 0;
    settled.forEach((r, i) => {
      if (r.status === "fulfilled") {
        if (r.value?.skipped) channels[names[i]] = "skipped";
        else { channels[names[i]] = "sent"; sentCount += 1; }
      } else {
        channels[names[i]] = "failed";
      }
    });

    if (sentCount === 0) {
      return new Response(JSON.stringify({ ok: false, channels }), { status: 502, headers });
    }
    return new Response(JSON.stringify({ ok: true, channels }), { status: 200, headers });
  }
};
