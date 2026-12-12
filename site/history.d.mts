export function record(entry: {
  phrase: string;
  kind: 'sample' | 'mic';
  glosses: number;
  spelled: number;
  delay: number;
}): void;
