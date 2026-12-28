import type { PriceChange } from '../ports.ts';

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});
const escapeHTML = (value: string) =>
  value.replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function priceIncreaseEmail(name: string, changes: PriceChange[]) {
  return render(
    name,
    changes,
    'Aumento no preço dos voos',
    'Aumento',
    '#9a3412',
  );
}

export function priceDecreaseEmail(name: string, changes: PriceChange[]) {
  return render(
    name,
    changes,
    'Queda no preço dos voos',
    'Economia',
    '#166534',
  );
}

function render(
  name: string,
  changes: PriceChange[],
  title: string,
  differenceLabel: string,
  color: string,
) {
  const searchName = name.replace(/[\r\n]+/g, ' ');
  const summary = `Busca: ${searchName}`;
  const fares = changes.map((
    { segments, previous_price_cents, price_cents },
  ) => ({
    flights: segments.map(({ number, origin, destination, departure }) => {
      const [date, time] = departure.split(' ');
      return `${number} · ${origin} → ${destination} · ${
        date.split('-').reverse().join('/')
      } ${time}`;
    }),
    previous: brl.format(previous_price_cents / 100),
    current: brl.format(price_cents / 100),
    difference: brl.format(Math.abs(price_cents - previous_price_cents) / 100),
  }));
  return {
    subject: `${title} · ${searchName}`,
    html: `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="font-family:Arial,sans-serif;color:#1f2937;background:#f3f4f6;padding:24px">
  <div style="max-width:600px;margin:auto;background:#fff;padding:24px;border-radius:12px">
    <h1 style="color:${color}">${title}</h1>
    <p>${escapeHTML(summary)}</p>
    ${
      fares.map(({ flights, previous, current, difference }) => `
      <div style="border-top:1px solid #e5e7eb;padding:12px 0">
        <p>${flights.map(escapeHTML).join('<br>')}</p>
        <p>Preço anterior: ${previous}<br><strong>Preço atual: ${current}</strong><br>
        <span style="color:${color}">${differenceLabel}: ${difference}</span></p>
      </div>`).join('')
    }
    <p>Alerta automático de voos · Find My</p>
  </div>
</body>
</html>`,
    text: [
      title,
      summary,
      ...fares.map(({ flights, previous, current, difference }) =>
        [
          ...flights,
          `Preço anterior: ${previous}`,
          `Preço atual: ${current}`,
          `${differenceLabel}: ${difference}`,
        ].join('\n')
      ),
      'Alerta automático de voos · Find My',
    ].join('\n\n'),
  };
}
