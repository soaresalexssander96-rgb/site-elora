// Avisos para o CLIENTE: notificação no celular/computador (Web Push) e e-mail.
// Nunca lança erro: se algo falhar, só registra no log.
//
// E-mail (configure UMA das opções na Vercel):
//   Gmail:  GMAIL_USER (ex.: eloraparfums@gmail.com) e GMAIL_APP_PASSWORD (senha de app de 16 letras do Google)
//   Resend: RESEND_API_KEY e EMAIL_REMETENTE com domínio verificado (ex.: "Elora Parfums <avisos@seudominio.com.br>")
//
// Notificação: as chaves VAPID são derivadas da conta de serviço do Firebase (nada a configurar).
// Para usar chaves próprias, defina VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY.
import crypto from 'node:crypto';
import { db, SITE_URL } from './_firebaseAdmin.js';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Ordem da curva P-256: a chave privada precisa ficar entre 1 e n-1
const N_P256 = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

let chaves = null;
export function chavesVapid() {
  if (chaves) return chaves;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    chaves = { publica: process.env.VAPID_PUBLIC_KEY, privada: process.env.VAPID_PRIVATE_KEY };
    return chaves;
  }
  let segredo = '';
  try { segredo = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}').private_key || ''; } catch (e) {}
  if (!segredo) return null;
  for (let i = 0; i < 10; i++) {
    const d = crypto.createHmac('sha256', segredo).update(`elora-vapid-v1-${i}`).digest();
    const v = BigInt('0x' + d.toString('hex'));
    if (v === 0n || v >= N_P256) continue;
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(d);
    chaves = { publica: b64url(ecdh.getPublicKey()), privada: b64url(d) };
    return chaves;
  }
  return null;
}

export const idInscricao = (endpoint) => crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 40);

async function comTempo(promessa, ms = 8000) {
  return Promise.race([promessa, new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]);
}

export async function enviarPush(uid, { titulo, texto, url, tag }) {
  const k = chavesVapid();
  if (!k || !uid) return 0;
  const snap = await db.collection('push_inscricoes').where('uid', '==', uid).get();
  if (snap.empty) return 0;
  const webpush = (await import('web-push')).default;
  webpush.setVapidDetails(`mailto:${process.env.GMAIL_USER || process.env.EMAIL_AVISO || 'contato@eloraparfums.com.br'}`, k.publica, k.privada);
  const carga = JSON.stringify({ titulo, texto, url: url || '/?crediario=1', tag: tag || 'crediario' });
  let enviados = 0;
  await Promise.all(snap.docs.map(async (d) => {
    try { await comTempo(webpush.sendNotification(d.data().inscricao, carga, { TTL: 86400 })); enviados++; }
    catch (e) {
      // Inscrição vencida ou cancelada pelo navegador: apaga
      if (e && (e.statusCode === 404 || e.statusCode === 410)) await d.ref.delete().catch(() => {});
      else console.error('Falha no push', e && (e.statusCode || e.message));
    }
  }));
  return enviados;
}

const esc = (s) => String(s || '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function htmlEmail({ titulo, texto, url, botao, rodape }) {
  const link = `${SITE_URL}${url || '/?crediario=1'}`;
  return `<!doctype html><html><body style="margin:0;background:#FDFBF7;font-family:Arial,Helvetica,sans-serif;color:#0A1128">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-family:Georgia,serif;font-size:22px;letter-spacing:6px;margin:0 0 4px">ELORA</p>
<p style="font-size:10px;letter-spacing:4px;color:#D4AF37;margin:0 0 28px">PARFUMS</p>
<div style="background:#fff;border:1px solid #eee;border-radius:12px;padding:24px">
<h1 style="font-family:Georgia,serif;font-size:20px;margin:0 0 12px">${esc(titulo)}</h1>
<p style="font-size:14px;line-height:1.6;margin:0 0 20px;white-space:pre-line">${esc(texto)}</p>
<a href="${link}" style="display:inline-block;background:#D4AF37;color:#fff;text-decoration:none;font-weight:bold;font-size:12px;letter-spacing:2px;text-transform:uppercase;padding:14px 22px;border-radius:6px">${esc(botao || 'Abrir Minha Conta')}</a>
</div>
<p style="font-size:11px;color:#999;margin-top:20px">${esc(rodape || 'Você recebeu este e-mail porque tem um pedido no EloraCred.')}</p>
</div></body></html>`;
}

export async function enviarEmail(para, { titulo, texto, url, botao, rodape }) {
  if (!para) return false;
  const assunto = `${titulo} — Elora Parfums`;
  const html = htmlEmail({ titulo, texto, url, botao, rodape });
  const textoPuro = `${texto}\n\n${SITE_URL}${url || '/?crediario=1'}`;
  if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
    const nodemailer = (await import('nodemailer')).default;
    const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') } });
    await comTempo(t.sendMail({ from: `"Elora Parfums" <${process.env.GMAIL_USER}>`, to: para, subject: assunto, text: textoPuro, html }));
    return true;
  }
  if (process.env.RESEND_API_KEY && process.env.EMAIL_REMETENTE) {
    const r = await comTempo(fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_REMETENTE, to: [para], subject: assunto, text: textoPuro, html })
    }));
    if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
    return true;
  }
  return false;
}

export const emailConfigurado = () => !!((process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) || (process.env.RESEND_API_KEY && process.env.EMAIL_REMETENTE));

// c: documento do crediário (usa c.uid e c.cliente.email). Retorna { push, email }.
export async function avisarCliente(c, aviso) {
  const r = { push: 0, email: false };
  await Promise.all([
    enviarPush(c.uid, aviso).then(n => { r.push = n; }).catch(e => console.error('Falha no aviso por push', e)),
    enviarEmail(c.cliente && c.cliente.email, aviso).then(ok => { r.email = ok; }).catch(e => console.error('Falha no e-mail ao cliente', e))
  ]);
  return r;
}
