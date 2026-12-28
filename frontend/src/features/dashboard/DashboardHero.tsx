import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import houseImage from './images/overview-house.jpg';
import flightImage from './images/overview-flight.jpg';
import hotelImage from './images/overview-hotel.jpg';

const categories = [
  {
    label: 'Imóveis',
    subject: 'house',
    image: houseImage,
    icon: 'home',
    description:
      'Encontre imóveis em Brasília e acompanhe os anúncios da sua seleção.',
    to: '/imoveis',
    action: 'Explorar imóveis',
  },
  {
    label: 'Voos',
    subject: 'flight',
    image: flightImage,
    icon: 'plane',
    description: 'Acompanhe suas rotas e compare os preços ao longo do tempo.',
    to: '/voos',
    action: 'Ver voos',
  },
  {
    label: 'Hotéis',
    subject: 'hotel',
    image: hotelImage,
    icon: 'bed',
    description: 'A busca de hotéis está a caminho.',
  },
] as const;

export function DashboardHero() {
  const [category, setCategory] = useState<(typeof categories)[number]>(
    categories[0],
  );

  return (
    <section className='discovery-hero' aria-labelledby='discovery-title'>
      <div className='discovery-content'>
        <div
          className='discovery-switcher'
          role='group'
          aria-label='Tipo de busca'
        >
          {categories.map((option) => (
            <button
              key={option.subject}
              type='button'
              aria-pressed={category === option}
              onClick={() => setCategory(option)}
            >
              <Icon name={option.icon} /> {option.label}
            </button>
          ))}
        </div>
        <div className='discovery-copy' aria-live='polite'>
          <h1 id='discovery-title' lang='en'>
            Find my <span>{category.subject}.</span>
          </h1>
          <p>{category.description}</p>
        </div>
        <div className='discovery-action'>
          {'to' in category
            ? (
              <Link className='button primary' to={category.to}>
                {category.action} <Icon name='arrow' />
              </Link>
            )
            : <span>Em breve</span>}
        </div>
      </div>
      <div className='discovery-image'>
        <img
          src={category.image}
          alt=''
          width='1440'
          height='960'
          fetchPriority='high'
        />
      </div>
    </section>
  );
}
