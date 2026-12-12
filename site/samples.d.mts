export const samples: { phrase: string; glosses: string[] }[];

export interface SceneLine {
  phrase: string;
  glosses: string[];
  kind?: 'yesno' | 'exclamation';
}

export const scene: {
  opening: SceneLine[];
  choices: { label: string; line: SceneLine }[];
  closing: SceneLine;
};
