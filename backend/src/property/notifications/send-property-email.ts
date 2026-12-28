import { sendResendEmail } from '../../platform/resend-email.ts';
import type { ScrapedListing } from '../../../../shared/property.ts';
import {
  generateEmailHTML,
  generateEmailText,
} from './property-email-template.ts';

/**
 * Envia email com os novos imóveis encontrados
 */
export async function sendNewPropertiesEmail(
  properties: ScrapedListing[],
  recipient: string,
): Promise<{ success: boolean; error?: string }> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) {
    return {
      success: false,
      error: 'RESEND_API_KEY não está configurada',
    };
  }

  // Se não há imóveis, não envia email
  if (properties.length === 0) {
    return {
      success: true,
      error: 'Nenhum imóvel novo para enviar',
    };
  }

  return await sendResendEmail(apiKey, recipient, () => ({
    subject: `🏠 ${properties.length} ${
      properties.length === 1
        ? 'Novo Imóvel Encontrado'
        : 'Novos Imóveis Encontrados'
    }!`,
    html: generateEmailHTML(properties),
    text: generateEmailText(properties),
  }));
}
