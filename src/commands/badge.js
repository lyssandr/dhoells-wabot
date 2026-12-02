// Fitur owner/badge (port dari vanXone V5) — ganti stiker badge (reply stiker)
// dan atur badge realtime on/off (reaction stiker otomatis di tiap pesan masuk).
// State tersimpan di src/database/badge.json via lib jstore.
const config = require('../../config')
const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const st = require('../utils/vanxone/badge')

function unwrap(msg) {
  if (!msg) return null
  let m = msg
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message
  return m
}

const react = (sock, from, msg, text) => sock.sendMessage(from, { react: { text, key: msg.key } }).catch(() => {})

module.exports = {
  name: 'badge',
  aliases: ['badgerealtime'],
  description: 'Ganti stiker badge (reply stiker) & aktifkan badge realtime: reaction stiker otomatis di tiap pesan masuk (khusus owner)',
  execute: async ({ sock, from, m, args, isOwner, quoted }) => {
    const prefix = config.prefix
    const reply = (t) => sock.sendMessage(from, { text: t }, { quoted: m })
    if (!isOwner) return reply('⛔ Fitur ini khusus owner.')
    const command = (m.commandUsed || 'badge').toLowerCase()

    if (command === 'badgerealtime') {
      const a = String(args[0] || '').toLowerCase()
      if (!['on', 'off'].includes(a)) return reply(`Status Badge Realtime: *${st.data.enabled ? 'ON' : 'OFF'}*\n\nGunakan:\n• *${prefix}badgerealtime on*\n• *${prefix}badgerealtime off*`)
      const next = a === 'on'
      if (st.data.enabled === next) return reply(`✗ Badge Realtime sudah ${next ? 'aktif' : 'nonaktif'} sebelumnya.`)
      if (next && !st.data.buffer) return reply(`✗ Belum ada stiker badge. Reply sebuah stiker dengan *${prefix}badge* dulu.`)
      st.data.enabled = next
      st.save()
      return reply(`✓ Badge Realtime berhasil ${next ? 'diaktifkan' : 'dinonaktifkan'}.`)
    }

    const quotedMsg = quoted ? unwrap(quoted.message) : null
    if (!quotedMsg?.stickerMessage) return reply(`❌ Reply sebuah stiker untuk mengganti badge.\n\nAktifkan reaction otomatis dengan *${prefix}badgerealtime on*.`)
    await react(sock, from, m, '⏱️')
    try {
      const mediaMessage = {
        key: { remoteJid: m.key.remoteJid, id: quoted.stanzaId, participant: quoted.rawSender },
        message: quotedMsg
      }
      const buffer = await downloadMediaMessage(mediaMessage, 'buffer', {}, { reuploadRequest: sock?.updateMediaMessage })
      if (!buffer?.length) throw new Error('Gagal mengunduh file stiker.')
      const animated = !!quotedMsg.stickerMessage.isAnimated
      st.data.buffer = buffer.toString('base64')
      st.data.isAnimated = animated
      st.data.updatedAt = Date.now()
      st.save()
      await react(sock, from, m, '✅')
      return reply(`✅ *Badge berhasil diganti!*\n\n*Tipe:* ${animated ? 'Animasi 🎞️' : 'Statis 🖼️'}\n*Ukuran:* ${(buffer.length / 1024).toFixed(1)} KB\n\nGunakan *${prefix}badgerealtime on/off* untuk mengatur reaction otomatis.`)
    } catch (err) {
      await react(sock, from, m, '❌')
      return reply(`❌ Gagal menyimpan badge: ${err.message}`)
    }
  }
}
