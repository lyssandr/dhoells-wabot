// Pengirim kartu HTML rich (pesan richResponseMessage ala Meta AI) — dipakai .play2.
// Pola yang sama dipakai .uno (buildUnoUnifiedResponse/sendUnoRich di vanXone V5).
'use strict'
const crypto = require('node:crypto')

function buildRichResponse({ title = 'Claryn', html = '', url = '' } = {}) {
  let trusted = ['example.com']
  let sourceUrl = url || 'https://example.com'
  try {
    if (url) {
      const parsed = new URL(url)
      trusted = [parsed.origin]
      sourceUrl = parsed.href
    }
  } catch {}
  return {
    response_id: `rich_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    sections: [
      {
        __typename: 'GenAIUnifiedResponseSection',
        view_model: {
          __typename: 'GenAISingleLayoutViewModel',
          primitive: { __typename: 'GenAIBotProgressStatusPrimitive', title, is_in_progress: true }
        }
      }
    ],
    embedded_screens: [
      {
        title,
        content: [
          {
            __typename: 'FOAIDNixelButtonSheets',
            tabs: [
              {
                id: 'tab_0',
                tab_header: title,
                sections: [
                  {
                    __typename: 'GenAIUnifiedResponseSection',
                    view_model: {
                      __typename: 'GenAISingleLayoutViewModel',
                      primitive: {
                        __typename: 'GenAIaeacdsnwHtmlPrimitive',
                        payload: html,
                        url: sourceUrl,
                        trusted_sources: trusted
                      }
                    }
                  }
                ]
              }
            ]
          }
        ],
        step_entries: []
      }
    ]
  }
}

async function sendHtml(sock, jid, html, label = 'Claryn') {
  if (typeof sock?.relayMessage !== 'function') return false
  try {
    const payload = buildRichResponse({ title: label, html })
    const messageId = typeof sock.generateMessageTag === 'function' ? sock.generateMessageTag() : crypto.randomBytes(8).toString('hex')
    await sock.relayMessage(
      jid,
      {
        messageContextInfo: {
          deviceListMetadata: {},
          deviceListMetadataVersion: 2,
          botMetadata: { messageDisclaimerText: '', richResponseSourcesMetadata: {} }
        },
        botForwardedMessage: {
          message: {
            richResponseMessage: {
              messageType: 1,
              unifiedResponse: { data: Buffer.from(JSON.stringify(payload)).toString('base64') },
              contextInfo: {
                forwardingScore: 1,
                isForwarded: true,
                forwardedAiBotMessageInfo: { botJid: '0@bot' },
                forwardOrigin: 4
              }
            }
          }
        }
      },
      { messageId }
    )
    return true
  } catch {
    return false
  }
}

module.exports = { sendHtml, buildRichResponse }
