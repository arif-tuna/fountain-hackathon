export type Mod = { id: string; ad: string; soru: number | null; dk: number | null }

export const MODLAR: Mod[] = [
  { id: "turkce", ad: "Türkçe", soru: 40, dk: 50 },
  { id: "sosyal", ad: "Sosyal", soru: 20, dk: 20 },
  { id: "matematik", ad: "Matematik", soru: 40, dk: 75 },
  { id: "fen", ad: "Fen", soru: 20, dk: 20 },
  { id: "tyt_denemesi", ad: "TYT denemesi", soru: 120, dk: 165 },
  { id: "calisma", ad: "Normal çalışma", soru: null, dk: null },
]