/**
 * Minimal Nightmail sender (https://nightmail.dev/docs.md, POST /v1/emails/send) shared by the alliance alerts
 * and approval emails. Uses the NIGHTMAIL_API_KEY Worker secret.
 */
import { env } from 'cloudflare:workers';

const NIGHTMAIL_SEND_URL = 'https://nightmail.dev/v1/emails/send';
export const SITE_ADDRESS = "No Man's Sky Recipes <traveler@nomansskyrecipes.com>";
export const SITE_MAILBOX = 'traveler@nomansskyrecipes.com';

const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/** The contact a submitter left, if it is an email address ("Discord username or email" field). */
export const emailFromContact = (contact: string | undefined): string | undefined => {
	const value = (contact ?? '').trim();
	return value.length <= 254 && EMAIL_PATTERN.test(value) ? value : undefined;
};

/**
 * Display name for internal notifications to traveler@: "<Name> via <label>", or just "<label>" when no name was
 * given. Strips quotes, angle brackets, backslashes and control characters, collapses whitespace, caps the name at 60.
 */
export const notificationFromName = (name: string | undefined, label: 'NMS Feedback' | 'NMS Alliances'): string => {
	const clean = (name ?? '')
		.replace(/["'<>\\]/g, '')
		// eslint-disable-next-line no-control-regex -- strip CR/LF and other control characters from a header value
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 60)
		.trim();
	return clean ? `${clean} via ${label}` : label;
};

export interface NightmailMessage {
	/** Display name; defaults to "No Man's Sky Recipes". The address is always traveler@. */
	fromName?: string;
	to: string;
	replyTo?: string;
	subject: string;
	text: string;
	idempotencyKey: string;
}

/** Sends one plain-text email from the site address. Returns the Nightmail email id. Throws on failure. */
export const sendNightmail = async (message: NightmailMessage): Promise<string> => {
	const apiKey = env.NIGHTMAIL_API_KEY;
	if (!apiKey) throw new Error('NIGHTMAIL_API_KEY is not set');
	const response = await fetch(NIGHTMAIL_SEND_URL, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${apiKey}`,
			'Content-Type': 'application/json',
			'Idempotency-Key': message.idempotencyKey,
		},
		body: JSON.stringify({
			from: message.fromName ? `${message.fromName} <${SITE_MAILBOX}>` : SITE_ADDRESS,
			to: message.to,
			...(message.replyTo ? { replyTo: [message.replyTo] } : {}),
			subject: message.subject.replace(/\s+/g, ' ').slice(0, 998),
			text: message.text,
		}),
		signal: AbortSignal.timeout(15000),
	});
	if (!response.ok) {
		let code = '';
		try {
			code = ((await response.json()) as { error?: { code?: string } }).error?.code ?? '';
		} catch {
			// Non-JSON error body; the status is enough.
		}
		// The same key is still being processed: that send goes out.
		if (response.status === 409 && code === 'IDEMPOTENCY_IN_PROGRESS') return 'duplicate-in-progress';
		throw new Error(`Nightmail send failed: HTTP ${response.status} ${code}`.trim());
	}
	try {
		return ((await response.json()) as { id?: string }).id ?? '';
	} catch {
		return '';
	}
};
