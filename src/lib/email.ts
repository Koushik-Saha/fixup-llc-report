import { Resend } from 'resend'

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null

// From-address resolution: EMAIL_FROM first, then the SMTP_FROM_EMAIL already
// set in production, then Resend's sandbox sender as a last resort (it only
// delivers to the Resend account owner, so warn loudly when it is used).
export const FROM_EMAIL =
    process.env.EMAIL_FROM || process.env.SMTP_FROM_EMAIL || 'onboarding@resend.dev'

if (!process.env.EMAIL_FROM && !process.env.SMTP_FROM_EMAIL) {
    console.warn(
        '[email] Neither EMAIL_FROM nor SMTP_FROM_EMAIL is set; falling back to ' +
        'onboarding@resend.dev, which only delivers to the Resend account owner. ' +
        'Set EMAIL_FROM to a verified sender.'
    )
}
if (!process.env.RESEND_API_KEY) {
    console.error('[email] RESEND_API_KEY is missing; all outgoing email is disabled.')
}

// Useful when sending to admins, defaulting to the verified dev email or configurable admin email
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || FROM_EMAIL

// Resend's SDK returns { error } instead of throwing, so an invalid/revoked
// API key used to fail silently. Surface it as a clear log line.
function logResendResult(context: string, result: { error?: unknown }) {
    const err = result?.error as { message?: string; statusCode?: number } | null | undefined
    if (err) {
        console.error(
            `[email] ${context} failed: Resend error` +
            `${err.statusCode ? ` ${err.statusCode}` : ''}: ` +
            `${err.message || 'unknown error'}. ` +
            'Check RESEND_API_KEY is valid and the from-domain is verified in Resend.'
        )
    }
}

export async function sendIrregularEditAlert({
    storeName,
    reportDate,
    editorName,
    changesText
}: {
    storeName: string
    reportDate: string
    editorName: string
    changesText: string
}) {
    if (!resend) {
        console.warn('No RESEND_API_KEY found. Skipping irregular edit alert email.')
        return
    }

    try {
        logResendResult('send', await resend.emails.send({
            from: FROM_EMAIL,
            to: ADMIN_EMAIL,
            subject: `⚠️ Irregular Edit Alert: ${storeName}`,
            html: `
                <h2>Irregular Edit Alert</h2>
                <p>A submitted report has been modified.</p>
                <ul>
                    <li><strong>Store:</strong> ${storeName}</li>
                    <li><strong>Report Date:</strong> ${reportDate}</li>
                    <li><strong>Edited By:</strong> ${editorName}</li>
                </ul>
                <h3>Changes Made:</h3>
                <pre style="background: #f4f4f5; padding: 12px; border-radius: 6px;">${changesText}</pre>
                <p>Please log in to the admin panel to review the full edit history.</p>
            `
        }))
    } catch (error) {
        console.error('Failed to send irregular edit alert:', error)
    }
}

export async function sendDailySummary({
    storeName,
    reportDate,
    netCash,
    cardAmount,
    totalDeposit,
    notes
}: {
    storeName: string
    reportDate: string
    netCash: number
    cardAmount: number
    totalDeposit: number
    notes: string | null
}) {
    if (!resend) {
        console.warn('No RESEND_API_KEY found. Skipping daily summary email.')
        return
    }

    try {
        logResendResult('send', await resend.emails.send({
            from: FROM_EMAIL,
            to: ADMIN_EMAIL, // Adjust to send to a specific list of recipients in the future
            subject: `📊 Daily Summary: ${storeName} (${reportDate})`,
            html: `
                <h2>Daily Report Summary</h2>
                <p><strong>Store:</strong> ${storeName}</p>
                <p><strong>Date:</strong> ${reportDate}</p>
                <hr />
                <p><strong>Net Cash (After Expenses):</strong> $${netCash.toFixed(2)}</p>
                <p><strong>Card Amount:</strong> $${cardAmount.toFixed(2)}</p>
                <p><strong>Total Calculated Deposit:</strong> <span style="font-size: 1.25rem; font-weight: bold;">$${totalDeposit.toFixed(2)}</span></p>
                
                ${notes ? `<h3>Notes:</h3><p style="background: #fffbeb; padding: 10px; border-left: 4px solid #f59e0b;">${notes}</p>` : ''}
                
                <p><a href="${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/admin/reports">View Report in Dashboard</a></p>
            `
        }))
    } catch (error) {
        console.error('Failed to send daily summary email:', error)
    }
}

export async function sendPasswordResetToken(email: string, token: string) {
    if (!resend) {
        console.warn('No RESEND_API_KEY found. Skipping password reset email.')
        console.log(`[DEV MODE] Password Reset Token for ${email}: ${token}`)
        return
    }

    const resetUrl = `${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/reset-password?token=${token}&email=${encodeURIComponent(email)}`

    try {
        logResendResult('send', await resend.emails.send({
            from: FROM_EMAIL,
            to: email,
            subject: '🔐 Password Reset Request – FixUp',
            html: `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Reset Your Password</title></head>
<body style="margin:0;padding:0;background-color:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:40px 20px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">

        <!-- Header -->
        <tr>
          <td align="center" style="padding-bottom:24px;">
            <div style="display:inline-block;background:#1e293b;border-radius:12px;padding:12px 24px;">
              <span style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:0.5px;">⚡ FixUp</span>
            </div>
          </td>
        </tr>

        <!-- Card -->
        <tr>
          <td style="background:#ffffff;border-radius:16px;box-shadow:0 4px 24px rgba(0,0,0,0.08);overflow:hidden;">

            <!-- Top accent bar -->
            <div style="background:linear-gradient(90deg,#2563eb,#4f46e5);height:5px;"></div>

            <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 40px 32px;">

              <!-- Lock icon -->
              <tr>
                <td align="center" style="padding-bottom:24px;">
                  <div style="width:64px;height:64px;background:#eff6ff;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:28px;line-height:64px;text-align:center;">🔐</div>
                </td>
              </tr>

              <!-- Title -->
              <tr>
                <td align="center" style="padding-bottom:8px;">
                  <h1 style="margin:0;font-size:24px;font-weight:700;color:#0f172a;">Reset Your Password</h1>
                </td>
              </tr>

              <!-- Subtitle -->
              <tr>
                <td align="center" style="padding-bottom:32px;">
                  <p style="margin:0;font-size:15px;color:#64748b;line-height:1.6;">
                    We received a request to reset the password for your account.<br>Click the button below to set a new password.
                  </p>
                </td>
              </tr>

              <!-- CTA Button -->
              <tr>
                <td align="center" style="padding-bottom:32px;">
                  <a href="${resetUrl}" style="display:inline-block;background:linear-gradient(135deg,#2563eb,#4f46e5);color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 40px;border-radius:10px;letter-spacing:0.3px;">
                    Reset My Password →
                  </a>
                </td>
              </tr>

              <!-- Warning box -->
              <tr>
                <td style="padding-bottom:28px;">
                  <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:16px 20px;">
                    <p style="margin:0;font-size:13px;color:#92400e;line-height:1.6;">
                      ⏱️ <strong>This link expires in 5 minutes.</strong> If it expires, you can request a new one from the login page.
                    </p>
                  </div>
                </td>
              </tr>

              <!-- Divider -->
              <tr><td style="border-top:1px solid #f1f5f9;padding-bottom:20px;"></td></tr>

              <!-- Not you? -->
              <tr>
                <td align="center">
                  <p style="margin:0;font-size:13px;color:#94a3b8;line-height:1.6;">
                    If you didn't request this, you can safely ignore this email.<br>Your password will not be changed.
                  </p>
                </td>
              </tr>

              <!-- Fallback URL -->
              <tr>
                <td align="center" style="padding-top:16px;">
                  <p style="margin:0;font-size:11px;color:#cbd5e1;">
                    Or copy this link: <span style="color:#2563eb;">${resetUrl}</span>
                  </p>
                </td>
              </tr>

            </table>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td align="center" style="padding-top:24px;">
            <p style="margin:0;font-size:12px;color:#94a3b8;">
              © ${new Date().getFullYear()} FixUp · This is an automated message, please do not reply.
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>
            `
        }))
    } catch (error) {
        console.error('Failed to send password reset email:', error)
    }
}

export async function sendMissingReportReminder(email: string, name: string, storeName: string, dateStr: string) {
    if (!resend) {
        console.warn('No RESEND_API_KEY found. Skipping missing report reminder.')
        console.log(`[DEV MODE] Missing Report Reminder for ${name} (${email}) at ${storeName} for Date: ${dateStr}`)
        return
    }

    try {
        const loginUrl = `${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/login`
        logResendResult('send', await resend.emails.send({
            from: FROM_EMAIL,
            to: email,
            subject: `Action Required: Missing Daily Report for ${dateStr}`,
            html: `
                <div style="font-family: sans-serif; color: #333;">
                    <h2>Missing Daily Report Notice</h2>
                    <p>Hi ${name},</p>
                    <p>Our records indicate that the daily closing report for <strong>${storeName}</strong> on <strong>${dateStr}</strong> has not yet been submitted.</p>
                    <p>Please log in immediately and submit your missing report to ensure accurate weekly reconciliation.</p>
                    <p>
                        <a href="${loginUrl}" style="display: inline-block; padding: 10px 20px; background-color: #2563eb; color: white; text-decoration: none; border-radius: 5px; font-weight: bold;">
                            Log in to FixUp
                        </a>
                    </p>
                    <p style="font-size: 12px; color: #666; margin-top: 20px;">This is an automated system reminder. Please contact your manager if you have already submitted this report.</p>
                </div>
            `
        }))
    } catch (error) {
        console.error('Failed to send missing report reminder:', error)
    }
}

export function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Invite email. Returns true only if Resend accepted it. Never logs the token. */
export async function sendInviteEmail({ email, name, companyName, role, token, expiresAt }: {
    email: string
    name?: string | null
    companyName: string
    role: string
    token: string
    expiresAt: Date
}): Promise<boolean> {
    if (!resend) {
        console.warn('[email] No RESEND_API_KEY; invite email not sent.')
        return false
    }
    const acceptUrl = `${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/invite/accept?token=${encodeURIComponent(token)}`
    try {
        const result = await resend.emails.send({
            from: FROM_EMAIL,
            to: email,
            subject: `You're invited to ${companyName} on FixUp`,
            html: `
                <div style="font-family: sans-serif; color: #333;">
                    <h2>Join ${escapeHtml(companyName)} on FixUp</h2>
                    <p>Hi ${escapeHtml(name || 'there')},</p>
                    <p>You've been invited as <strong>${escapeHtml(role)}</strong> for
                    <strong>${escapeHtml(companyName)}</strong>'s daily store reports.
                    Set your own password to activate your account:</p>
                    <p><a href="${acceptUrl}" style="display:inline-block;padding:10px 20px;background-color:#2563eb;color:white;text-decoration:none;border-radius:5px;font-weight:bold;">Accept invite</a></p>
                    <p style="font-size:12px;color:#666;">This link expires on ${expiresAt.toUTCString()} and can be used once.
                    If you weren't expecting this invite, ignore this email.</p>
                </div>`,
        })
        logResendResult('invite', result)
        return !result.error
    } catch (error) {
        console.error('Failed to send invite email:', error)
        return false
    }
}

export type OwnerDigestStoreLine = {
    storeName: string
    date: string // store-local YYYY-MM-DD the line describes
    status: 'Reported' | 'Missing' | 'Pending' | 'Closed'
    grossToday: string // pre-formatted money, e.g. "$1,234.50" or "—"
}

/**
 * Owner 9 PM digest to a company's admins (see /api/cron/owner-digest).
 * Returns true only when Resend accepted the send, so the cron endpoint
 * can dedupe on success and retry next hour on failure.
 */
export async function sendOwnerDigest({
    to,
    companyName,
    digestDate,
    stores,
    anomalyCount,
}: {
    to: string[]
    companyName: string
    digestDate: string
    stores: OwnerDigestStoreLine[]
    anomalyCount: number
}): Promise<boolean> {
    if (!resend) {
        console.warn('[email] No RESEND_API_KEY found. Skipping owner digest.')
        return false
    }
    if (to.length === 0) return false

    const base = (process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(/\/$/, '')
    const rows = stores.map(s => `
        <tr>
            <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(s.storeName)}</td>
            <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(s.date)}</td>
            <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(s.status)}</td>
            <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${escapeHtml(s.grossToday)}</td>
        </tr>`).join('')
    const missing = stores.filter(s => s.status === 'Missing').length
    const pending = stores.filter(s => s.status === 'Pending').length

    try {
        const result = await resend.emails.send({
            from: FROM_EMAIL,
            to,
            subject: `🌙 Daily digest — ${companyName} (${digestDate})${missing ? `: ${missing} missing` : ''}`,
            html: `
                <div style="font-family: sans-serif; color: #111827;">
                    <h2>Daily digest — ${escapeHtml(companyName)}</h2>
                    <p>${escapeHtml(digestDate)} · ${missing} missing · ${pending} pending · ${anomalyCount} open anomal${anomalyCount === 1 ? 'y' : 'ies'} (not snoozed)</p>
                    <table style="border-collapse:collapse;width:100%;">
                        <thead><tr>
                            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Store</th>
                            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Date (store-local)</th>
                            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Report</th>
                            <th style="text-align:right;padding:8px;border-bottom:2px solid #e5e7eb;">Gross today</th>
                        </tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                    <p style="margin-top:16px;">
                        <a href="${base}/admin/dashboard" style="display:inline-block;padding:10px 20px;background-color:#2563eb;color:white;text-decoration:none;border-radius:5px;font-weight:bold;">Open dashboard</a>
                        <a href="${base}/admin/anomalies" style="margin-left:12px;">Review anomalies</a>
                    </p>
                    <p style="font-size:12px;color:#6b7280;">Gross = cash + card + digital payments (Zelle/Venmo/Cash App/Apple Pay) for the store-local date shown. Sent once per company per day after the store report cutoff + grace.</p>
                </div>
            `,
        })
        logResendResult('owner-digest', result)
        return !result?.error
    } catch (error) {
        console.error('Failed to send owner digest:', error)
        return false
    }
}
