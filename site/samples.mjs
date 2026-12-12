export const samples = [
  { phrase: 'Hola, avui.', glosses: ['HOLA', 'AVUI'] },
  { phrase: 'Espera aquí.', glosses: ['ESPERAR', 'AQUÍ'] },
  { phrase: 'Gràcies.', glosses: ['GRÀCIES'] },
];

export const scene = {
  opening: [
    { phrase: 'Hola, molt de gust.', glosses: ['HOLA', 'MOLT DE GUST'] },
    { phrase: 'L’hospital?', glosses: ['HOSPITAL'], kind: 'yesno' },
  ],
  choices: [
    { label: 'A l’esquerra', line: { phrase: 'L’hospital és a l’esquerra.', glosses: ['HOSPITAL', 'A L’ESQUERRA'] } },
    { label: 'A la dreta', line: { phrase: 'L’hospital és a la dreta.', glosses: ['HOSPITAL', 'A LA DRETA'] } },
  ],
  closing: { phrase: 'Gràcies!', glosses: ['GRÀCIES'], kind: 'exclamation' },
};
