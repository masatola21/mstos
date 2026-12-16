export async function onRequestPost({ request, env }) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: "送信元を確認できませんでした。" }, 403);
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 20_000) return json({ error: "入力が長すぎます。" }, 413);
  const form = await request.formData();
  const name = String(form.get("name") || "").trim().slice(0, 80);
  const email = String(form.get("email") || "").trim().slice(0, 254);
  const phone = String(form.get("phone") || "").trim().slice(0, 30);
  const category = String(form.get("category") || "").trim().slice(0, 60);
  const message = String(form.get("message") || "").trim().slice(0, 3000);
  const token = String(form.get("cf-turnstile-response") || "");
  if (String(form.get("website") || "").trim()) return json({ ok: true });
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !category || !message) return json({ error: "必須項目をご確認ください。" }, 400);
  if (!["外装・外構", "水回り", "内装", "その他・まだ決まっていない"].includes(category)) return json({ error: "相談内容を選び直してください。" }, 400);
  if (!token || !env.TURNSTILE_SECRET_KEY) return json({ error: "スパム対策の確認ができません。少し時間をおいて再度お試しください。" }, 400);
  const verify = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: request.headers.get("CF-Connecting-IP") || "" }) });
  const result = await verify.json();
  if (!result.success) return json({ error: "スパム対策の確認に失敗しました。再度チェックしてください。" }, 400);
  if (!env.RESEND_API_KEY || !env.INBOX_EMAIL || !env.FROM_EMAIL) return json({ error: "フォームの送信設定が完了していません。お電話またはLINEでご連絡ください。" }, 503);
  const esc = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const send = async (payload) => {
    const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { "authorization": `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify(payload) });
    if (!res.ok) throw new Error("mail delivery failed");
  };
  try {
    const safeName = esc(name), safeEmail = esc(email), safePhone = esc(phone || "未記入"), safeCategory = esc(category), safeMessage = esc(message).replace(/\r?\n/g, "<br>");
    await send({ from: env.FROM_EMAIL, to: [env.INBOX_EMAIL], reply_to: email, subject: `【O.T.Iテクノ】お問い合わせ：${category}`, text: `お名前：${name}\nメール：${email}\n電話：${phone || "未記入"}\n相談内容：${category}\n\n${message}`, html: `<h2>ホームページからのお問い合わせ</h2><p>お名前：${safeName}<br>メール：${safeEmail}<br>電話：${safePhone}<br>相談内容：${safeCategory}</p><p>${safeMessage}</p>` });
    await send({ from: env.FROM_EMAIL, to: [email], reply_to: env.INBOX_EMAIL, subject: "【O.T.Iテクノ】お問い合わせを受け付けました", text: `${name} 様\n\nお問い合わせありがとうございます。以下の内容で受け付けました。担当者より折り返しご連絡いたします。\n\n相談内容：${category}\n\n${message}\n\nO.T.Iテクノ\n電話：090-6807-3419`, html: `<p>${safeName} 様</p><p>お問い合わせありがとうございます。以下の内容で受け付けました。担当者より折り返しご連絡いたします。</p><p><b>相談内容：</b>${safeCategory}</p><p>${safeMessage}</p><p>O.T.Iテクノ<br>電話：090-6807-3419</p>` });
    return json({ ok: true });
  } catch { return json({ error: "送信に失敗しました。電話またはLINEでご連絡ください。" }, 502); }
}
