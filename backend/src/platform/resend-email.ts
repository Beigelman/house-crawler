import { Resend } from 'resend';
import { logger } from './logger.ts';

type Message = { subject: string; html: string; text: string };

export async function sendResendEmail(
  apiKey: string,
  recipient: string,
  message: () => Message,
): Promise<{ success: boolean; error?: string }> {
  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from: Deno.env.get('FROM_EMAIL') || 'onboarding@resend.dev',
      to: [recipient],
      ...message(),
    });

    if (error) {
      const message = error.message.replaceAll(recipient, '[REDACTED]');
      logger.error('email.delivery_failed', { name: error.name, message });
      return { success: false, error: `Erro ao enviar email: ${message}` };
    }

    logger.info('email.sent', { email_id: data?.id });
    return { success: true };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error))
      .replaceAll(recipient, '[REDACTED]');
    logger.error('email.failed', message);
    return { success: false, error: `Exceção ao enviar email: ${message}` };
  }
}
