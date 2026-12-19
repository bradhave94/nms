/**
 * Feedback form (/feedback/) handling, posted to /api/feedback/. Sends through Nightmail
 * (https://nightmail.dev/docs.md, POST /v1/emails/send) to traveler@nomansskyrecipes.com using the
 * NIGHTMAIL_API_KEY Worker secret. Spam checks mirror the alliance submit form: a honeypot field and a
 * minimum fill time. Automated-looking submissions get the normal thank-you and nothing is sent.
 */
import { env } from 'cloudflare:workers';
import { notificationFromName } from './nightmail';

export interface FeedbackValues {
	name: string;
	email: string;
	subject: string;
	message: string;
}

export type FeedbackField = keyof FeedbackValues;
export type FeedbackFieldErrors = Partial<Record<FeedbackField, string>>;

export const EMPTY_FEEDBACK: FeedbackValues = { name: '', email: '', subject: '', message: '' };

export const FEEDBACK_LIMITS = { name: 80, email: 120, subject: 120, message: 5000 } as const;

// Humans take longer than this to fill in the form; most bots don't.
const MIN_FILL_MILLISECONDS = 3000;
const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

const NIGHTMAIL_SEND_URL = 'https://nightmail.dev/v1/emails/send';
const FEEDBACK_TO = 'traveler@nomansskyrecipes.com';

export const THANK_YOU_URL = '/feedback/?sent=1';

/** Same submission (same form render and same fields) reuses the key, so double-clicks and resubmits don't send twice. */
const idempotencyKey = async (values: FeedbackValues, startedAt: string): Promise<string> => {
	const data = new TextEncoder().encode(JSON.stringify([startedAt, values]));
	const digest = await crypto.subtle.digest('SHA-256', data);
	return `feedback-${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;
};

const field = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
};

export const feedbackFromForm = (form: FormData): FeedbackValues => ({
	name: field(form, 'name').replace(/\s+/g, ' '),
	email: field(form, 'email'),
	subject: field(form, 'subject'),
	message: field(form, 'message'),
});

export const validateFeedback = (values: FeedbackValues): FeedbackFieldErrors => {
	const errors: FeedbackFieldErrors = {};
	if (!values.name) errors.name = 'Please enter your name.';
	else if (values.name.length > FEEDBACK_LIMITS.name) errors.name = `Name can be at most ${FEEDBACK_LIMITS.name} characters.`;

	if (values.email && (values.email.length > FEEDBACK_LIMITS.email || !EMAIL_PATTERN.test(values.email)))
		errors.email = 'Please enter a valid email address, or leave it blank.';

	if (!values.subject) errors.subject = 'Please enter a subject.';
	else if (values.subject.length > FEEDBACK_LIMITS.subject)
		errors.subject = `Subject can be at most ${FEEDBACK_LIMITS.subject} characters.`;

	if (!values.message) errors.message = 'Please enter a message.';
	else if (values.message.length > FEEDBACK_LIMITS.message)
		errors.message = `Message can be at most ${FEEDBACK_LIMITS.message.toLocaleString('en-US')} characters.`;
	return errors;
};

export const looksAutomated = (form: FormData, now = Date.now()): boolean => {
	const startedAt = Number(form.get('startedAt'));
	return (
		String(form.get('websiteConfirm') ?? '') !== '' ||
		!Number.isFinite(startedAt) ||
		now - startedAt < MIN_FILL_MILLISECONDS
	);
};

/**
 * Sends one feedback email. Throws on a missing key or a non-2xx Nightmail response.
 * Returns the Nightmail email id (logged for delivery checks).
 */
export const sendFeedbackEmail = async (values: FeedbackValues, startedAt: string): Promise<string> => {
	const apiKey = env.NIGHTMAIL_API_KEY;
	if (!apiKey) throw new Error('NIGHTMAIL_API_KEY is not set');

	// Keep the subject on one line.
	const subject = values.subject.replace(/\s+/g, ' ');
	const text = [
		`Name: ${values.name}`,
		`Email: ${values.email || 'no email given'}`,
		`Subject: ${subject}`,
		'',
		values.message,
		'',
	].join('\n');

	const response = await fetch(NIGHTMAIL_SEND_URL, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${apiKey}`,
			'Content-Type': 'application/json',
			'Idempotency-Key': await idempotencyKey(values, startedAt),
		},
		body: JSON.stringify({
			from: FEEDBACK_TO,
			fromName: notificationFromName(values.name, 'NMS Feedback'),
			to: FEEDBACK_TO,
			...(values.email ? { replyTo: [values.email] } : {}),
			subject: `[Feedback] ${subject}`,
			text,
		}),
		signal: AbortSignal.timeout(15000),
	});
	if (!response.ok) {
		let code = '';
		try {
			const body = (await response.json()) as { error?: { code?: string } };
			code = body.error?.code ?? '';
		} catch {
			// Non-JSON error body; the status is enough.
		}
		// A double-click while the first send is still running: that send goes out, so treat it as sent.
		if (response.status === 409 && code === 'IDEMPOTENCY_IN_PROGRESS') return 'duplicate-in-progress';
		throw new Error(`Nightmail send failed: HTTP ${response.status} ${code}`.trim());
	}
	let id = '';
	try {
		const body = (await response.json()) as { id?: string };
		id = body.id ?? '';
	} catch {
		// Ignore an unreadable success body.
	}
	// eslint-disable-next-line no-console -- one line per send so delivery can be confirmed in Workers Logs
	console.log('Feedback email sent', id);
	return id;
};
