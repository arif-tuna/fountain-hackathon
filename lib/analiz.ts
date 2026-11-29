export type OturumKaydi = {
  id: string
  mod: string
  hedef_dk: number | null
  baslangic: string
  bitis: string | null
  paylasildi: boolean
}
export type OlayKaydi = { saniye: number; tur: string }
export type SoruKaydi = { soru_no: number; sure_sn: number }

export const OLAY_ETIKET: Record<string, string> = {
  telefon: "Telefona yöneldi",
  masadan_kalkti: "Masadan kalktı",
  yuz_kayip: "Yüzü ekrandan çıktı",
  yana_bakti: "Sık sık başını yana çevirdi",
  bas_hareketi: "Başını sık sık aşağı yukarı oynattı",
}

export const BLOK_DK = 5

const medyan = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function analizEt(o: OturumKaydi, olaylar: OlayKaydi[], sorular: SoruKaydi[]) {
  const bitis = o.bitis ? new Date(o.bitis).getTime() : Date.now()
  const toplamSn = Math.max(1, Math.round((bitis - new Date(o.baslangic).getTime()) / 1000))
  const blokSayisi = Math.max(1, Math.ceil(toplamSn / (BLOK_DK * 60)))

  const bloklar = Array.from({ length: blokSayisi }, (_, i) => ({
    blok: `${i * BLOK_DK}-${(i + 1) * BLOK_DK}`,
    olay: 0,
  }))
  const sayilar: Record<string, number> = {}
  for (const e of olaylar) {
    const i = Math.min(blokSayisi - 1, Math.floor(e.saniye / (BLOK_DK * 60)))
    bloklar[i].olay++
    sayilar[e.tur] = (sayilar[e.tur] ?? 0) + 1
  }

  const kirilmaIdx = toplamSn >= 5 * 60 ? bloklar.findIndex((b) => b.olay >= 2) : -1
  const kirilmaDk = kirilmaIdx >= 0 ? kirilmaIdx * BLOK_DK : null

  // Soru başı süre: ilk üçte bir ile son üçte birin medyanı
  let soruOzet: string | null = null
  if (sorular.length >= 6) {
    const s = sorular.map((x) => x.sure_sn)
    const ucte = Math.floor(s.length / 3)
    const ilk = medyan(s.slice(0, ucte))
    const son = medyan(s.slice(-ucte))
    if (ilk > 0) {
      const yuzde = Math.round((son / ilk - 1) * 100)
      soruOzet =
        yuzde > 10
          ? `Son sorularda soru başı süre ilk sorulara göre %${yuzde} arttı (${Math.round(ilk)} sn → ${Math.round(son)} sn).`
          : `Soru başı süre oturum boyunca dengeli kaldı (${Math.round(ilk)} sn → ${Math.round(son)} sn).`
    }
  }

  const yeterli = toplamSn >= 5 * 60

  let oneri: string
  if (!yeterli) {
    oneri = "Oturum çok kısa olduğu için öneri çıkarılamadı. Kırılma noktasını görmek için en az 5 dakikalık bir oturum gerekir."
  } else if (kirilmaDk === null) {
    oneri = "Bu oturumda belirgin bir odak düşüşü görülmedi. Bir sonraki oturumda süreyi 5 dakika uzatmayı deneyin."
  } else if (kirilmaDk === 0) {
    oneri = "Dağılma oturumun en başından itibaren görüldü. 10 dakikalık bloklarla başlayıp her hafta 5 dakika uzatmayı deneyin."
  } else {
    oneri = `Odak ${kirilmaDk}–${kirilmaDk + BLOK_DK}. dakikalar arasında düşmeye başladı. ${Math.max(10, kirilmaDk)} dakikalık bloklarla başlayıp her hafta 5 dakika uzatmayı deneyin.`
  }

  const toplamOlay = olaylar.length
  const sureYazi =
    toplamSn < 60 ? `${toplamSn} saniyelik` : `${Math.round(toplamSn / 60)} dakikalık`

  let ozetCumle: string
  if (!yeterli) {
    ozetCumle = `${sureYazi} çok kısa bir oturum: ${toplamOlay} dikkat uyarısı alındı. Odak analizi için en az 5 dakika gerekir.`
  } else if (kirilmaDk === null) {
    ozetCumle = `${sureYazi} oturumda ${toplamOlay} dikkat uyarısı alındı. Belirgin bir odak düşüşü görülmedi.`
  } else {
    ozetCumle = `${sureYazi} oturumda ${toplamOlay} dikkat uyarısı alındı. Odak ${kirilmaDk}–${kirilmaDk + BLOK_DK}. dakikalar arasında düşmeye başladı.`
  }

  return { toplamSn, toplamOlay, sayilar, bloklar, kirilmaDk, soruOzet, oneri, ozetCumle, yeterli }
}