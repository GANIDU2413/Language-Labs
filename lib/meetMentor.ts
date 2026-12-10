export const MEET_MENTOR_COOLDOWN_MS = 24 * 60 * 60 * 1000

function buildWhatsAppUrl(number: string, message: string): string {
  const digits = number.replace(/\D/g, '')
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

export function computeMeetMentorCooldown(
  lastSentAtMillis: number | null | undefined,
  nowMillis = Date.now()
): { canContact: boolean; nextAllowedAtMillis: number | null } {
  if (!lastSentAtMillis || lastSentAtMillis <= 0) {
    return { canContact: true, nextAllowedAtMillis: null }
  }
  const nextAllowedAtMillis = lastSentAtMillis + MEET_MENTOR_COOLDOWN_MS
  if (nowMillis < nextAllowedAtMillis) {
    return { canContact: false, nextAllowedAtMillis }
  }
  return { canContact: true, nextAllowedAtMillis: null }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface MeetMentorEmailInput {
  mentorFirstName: string
  studentName: string
  studentEmail: string
  studentPhone?: string
  labName: string
  labTypeName?: string | null
  schedule: string
}

export function buildMeetMentorEmailBody(input: MeetMentorEmailInput): string {
  const safeMentor = escapeHtml(input.mentorFirstName || 'Mentor')
  const safeName = escapeHtml(input.studentName)
  const safeEmail = escapeHtml(input.studentEmail)
  const safePhone = input.studentPhone ? escapeHtml(input.studentPhone) : ''
  const safeLab = escapeHtml(input.labName)
  const safeType = input.labTypeName ? escapeHtml(input.labTypeName) : 'Not assigned'
  const safeSchedule = escapeHtml(input.schedule)

  const waUrl = input.studentPhone?.trim()
    ? buildWhatsAppUrl(
        input.studentPhone,
        `Hi ${input.studentName}! I'm your Language Labs mentor for ${input.labName}.`
      )
    : null

  return `
    <p style="margin:0 0 14px;">Hi ${safeMentor},</p>
    <p style="margin:0 0 16px;">
      <strong>${safeName}</strong> from your <strong>${safeLab}</strong> batch clicked
      <em>Meet Your Mentor</em> and shared their contact details so you can reach out on WhatsApp:
    </p>
    <table width="100%" style="background:#E6F1FB;border-radius:12px;padding:14px;border-collapse:collapse;font-size:14px;">
      <tr>
        <td style="padding:5px 0;color:#6B7280;width:130px;">Student Name</td>
        <td style="padding:5px 0;font-weight:bold;color:#0A1628;">${safeName}</td>
      </tr>
      <tr>
        <td style="padding:5px 0;color:#6B7280;">Email</td>
        <td style="padding:5px 0;color:#0A1628;">${safeEmail}</td>
      </tr>
      <tr>
        <td style="padding:5px 0;color:#6B7280;">Phone / WhatsApp</td>
        <td style="padding:5px 0;font-weight:bold;color:#0A1628;">${safePhone || 'Not provided'}</td>
      </tr>
      <tr>
        <td style="padding:5px 0;color:#6B7280;">Enrolled Lab</td>
        <td style="padding:5px 0;color:#0A1628;">${safeLab}</td>
      </tr>
      <tr>
        <td style="padding:5px 0;color:#6B7280;">Lab Type</td>
        <td style="padding:5px 0;color:#0A1628;">${safeType}</td>
      </tr>
      <tr>
        <td style="padding:5px 0;color:#6B7280;">Class Schedule</td>
        <td style="padding:5px 0;color:#0A1628;">${safeSchedule}</td>
      </tr>
    </table>
    ${
      waUrl
        ? `<p style="text-align:center;margin:24px 0 8px;">
            <a href="${escapeHtml(waUrl)}" style="background:#25D366;color:#FFFFFF;text-decoration:none;padding:12px 26px;border-radius:12px;font-weight:bold;display:inline-block;">
              Message on WhatsApp
            </a>
          </p>`
        : ''
    }
    <p style="margin:16px 0 0;font-size:13px;color:#6B7280;">
      Sent from the Language Labs Student Dashboard.
    </p>
  `
}
