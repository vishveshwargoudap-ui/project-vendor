// Stable fictional owner IDs keep development fixtures separate from sign-in accounts.
module.exports = [
  {
    ownerId: '00000000000000000000da01', reference: 'DEMO-STALL-1', mobile: '9000100000',
    name: 'Meera’s Fruit Cart', category: 'Fruit', area: 'Jayanagar',
    coordinates: [77.58325, 12.92928],
    landmark: 'Market entrance, 4th Block', hours: '8 am – 6 pm',
    products: [
      { name: 'Mangoes', paise: 12000, unit: 'kg' },
      { name: 'Bananas', paise: 6000, unit: 'dozen' }
    ]
  },
  {
    ownerId: '00000000000000000000da02', reference: 'DEMO-STALL-2', mobile: '9000100001',
    name: 'Ravi’s Flower Stand', category: 'Flowers', area: 'Basavanagudi',
    coordinates: [77.57142, 12.94375],
    landmark: 'Beside the market clock', hours: '7 am – 2 pm',
    products: [
      { name: 'Jasmine', paise: 4000, unit: 'string' },
      { name: 'Marigolds', paise: 3000, unit: 'bunch' }
    ]
  },
  {
    ownerId: '00000000000000000000da03', reference: 'DEMO-STALL-3', mobile: '9000100002',
    name: 'Asha’s Tea Corner', category: 'Drinks', area: 'Indiranagar',
    coordinates: [77.64115, 12.97136],
    landmark: 'Opposite the park gate', hours: '7 am – 5 pm',
    products: [
      { name: 'Masala tea', paise: 1500, unit: 'cup' },
      { name: 'Filter coffee', paise: 2000, unit: 'cup' }
    ]
  }
];
