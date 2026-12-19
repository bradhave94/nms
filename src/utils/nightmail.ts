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

export interface NightmailMessage {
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
			from: SITE_ADDRESS,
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
