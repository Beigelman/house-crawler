import { delay } from '@std/async/delay';
import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';

import type {
  ScrapedListing,
  SearchParams,
} from '../../../../shared/property.ts';
import { parsePropertyHtml } from './parse-property-html.ts';
import { fetchWithRetry, HttpError } from '../../platform/http-client.ts';
import { logger, withLogContext } from '../../platform/logger.ts';
import { sanitizeDiagnostic } from '../../platform/diagnostics.ts';
import type { InconclusiveReason, ValidationResult } from '../ports.ts';

export interface ProviderConfig {
  name: string;
  baseUrl: string;
  delayMs?: number;
}

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept':
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
  'Accept-Encoding': 'gzip, deflate, br',
  'Referer': 'https://www.wimoveis.com.br/',
  'Connection': 'keep-alive',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'same-origin',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
  'Cache-Control': 'max-age=0',
};

export abstract class PropertyProvider {
  public name: string;
  protected searchParams: SearchParams;
  protected requestHeaders: HeadersInit = HEADERS;

  constructor(
    name: string,
    searchParams: SearchParams,
    protected signal?: AbortSignal,
  ) {
    this.name = name;
    this.searchParams = searchParams;
  }

  /**
   * Método principal para coletar todas as propriedades do provider
   */
  async collect(): Promise<ScrapedListing[]> {
    return (await this.collectOutcome()).properties;
  }

  async collectOutcome(): Promise<
    { properties: ScrapedListing[]; outcome: string; error: string | null }
  > {
    return await withLogContext({
      provider_name: this.name,
      search_params: this.searchParams,
    }, async () => {
      const properties: ScrapedListing[] = [];
      let failed = 0;
      let error: string | null = null;
      try {
        const links = await this.collectListingLinks(
          this.buildListUrl(this.searchParams),
        );
        logger.info('listings.discovered', { count: links.length });
        for (const url of links) {
          this.signal?.throwIfAborted();
          await withLogContext({ listing_url: url }, async () => {
            const started = performance.now();
            logger.info('listing.started');
            try {
              const p = await this.parseProperty(url);
              if (!p.title) throw new Error('parse title missing');
              properties.push(p);
              logger.info('listing.completed', {
                listing: p,
                duration_ms: Math.round(performance.now() - started),
              });
            } catch (e) {
              logger.error('listing.failed', e, {
                duration_ms: Math.round(performance.now() - started),
              });
              failed++;
              error = sanitizeDiagnostic(e);
            }
          });
          await delay(1200, { signal: this.signal });
        }
        return {
          properties,
          outcome: failed
            ? (properties.length ? 'partial' : 'failed')
            : 'succeeded',
          error,
        };
      } catch (e) {
        logger.error('provider.crawl_failed', e);
        return {
          properties,
          outcome: properties.length ? 'partial' : 'failed',
          error: sanitizeDiagnostic(e),
        };
      }
    });
  }

  async verify(url: string): Promise<ValidationResult> {
    let attempts = 0;
    let response: Response;
    try {
      response = await fetchWithRetry(url, {
        headers: this.requestHeaders,
        signal: this.signal,
        onAttempt: (attempt) => attempts = attempt,
      });
    } catch (error) {
      this.signal?.throwIfAborted();
      const status = error instanceof HttpError ? error.status : undefined;
      if (status === 404 || status === 410) {
        return { last_check_result: 'removed', http_status: status, attempts };
      }
      let reason: InconclusiveReason;
      if (status === 403 || status === 429) reason = 'provider_blocked';
      else if (status !== undefined) reason = 'unexpected_http_status';
      else if (error instanceof DOMException && error.name === 'TimeoutError') {
        reason = 'request_timeout';
      } else if (error instanceof TypeError || error instanceof DOMException) {
        reason = 'network_error';
      } else {
        throw error;
      }
      return {
        last_check_result: 'unknown',
        reason,
        error,
        http_status: status,
        attempts,
      };
    }

    const details = { http_status: response.status, attempts };
    try {
      const html = await response.text();
      const $ = load(html);
      if (
        response.headers.get('cf-mitigated') === 'challenge' ||
        $('#challenge-form, script[src*="/cdn-cgi/challenge-platform/"]').length
      ) {
        return {
          last_check_result: 'unknown',
          reason: 'provider_blocked',
          ...details,
        };
      }
      const text = $('body').text();
      if (
        /an[uú]ncio (?:foi )?removido|im[oó]vel (?:foi )?removido/i.test(text)
      ) return { last_check_result: 'removed', ...details };
      const p = parsePropertyHtml(
        html,
        url,
        this.name === 'DF Imóveis' ? 'dfimoveis' : 'wimoveis',
      );
      if (!p.title) {
        return {
          last_check_result: 'unknown',
          reason: 'missing_title',
          ...details,
        };
      }
      if (p.price_cents == null) {
        return {
          last_check_result: 'unknown',
          reason: 'missing_price',
          ...details,
        };
      }
      return { last_check_result: 'active', ...details };
    } catch (error) {
      this.signal?.throwIfAborted();
      return {
        last_check_result: 'unknown',
        reason: 'parsing_error',
        error,
        ...details,
      };
    }
  }

  /**
   * Valida se um url de propriedade ainda é válido
   * Verifica se a página existe E se os elementos (título/preço) podem ser extraídos
   */
  abstract isValid(url: string): Promise<boolean>;

  /**
   * Busca o documento HTML usando Cheerio
   */
  protected async getDocument(url: string): Promise<CheerioAPI> {
    const response = await fetchWithRetry(url, {
      headers: this.requestHeaders,
      signal: this.signal,
    });
    const html = await response.text();
    return load(html);
  }

  /**
   * Método abstrato para coletar links de imóveis da página de listagem
   */
  protected abstract collectListingLinks(listUrl: string): Promise<string[]>;

  /**
   * Método abstrato para parsear um imóvel a partir de sua URL
   */
  protected abstract parseProperty(url: string): Promise<ScrapedListing>;

  /**
   * Método abstrato para construir a URL de listagem a partir dos parâmetros de busca
   */
  protected abstract buildListUrl(searchParams: SearchParams): string;

  /**
   * Imprime informações sobre uma propriedade coletada
   */
  protected printProperty(property: ScrapedListing): void {
    logger.info('listing.observed', {
      provider_name: this.name,
      listing: property,
    });
  }

  protected handleError(error: unknown): void {
    logger.error('provider.failed', error, { provider_name: this.name });
  }
}
