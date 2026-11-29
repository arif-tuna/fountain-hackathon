import type { FaceLandmarker, ObjectDetector } from "@mediapipe/tasks-vision"

export type OlayTuru = "telefon" | "masadan_kalkti" | "yuz_kayip" | "yana_bakti" | "bas_hareketi"
export type Olay = { saniye: number; tur: OlayTuru }

// Kalibrasyon sonucu: öğrencinin test çözerkenki "normal" duruşu
export type Kalibrasyon = {
  durum: "iyi" | "yuz_az" | "kisi_yok"
  yuzOrani: number // ölçüm boyunca yüzün görüldüğü karelerin oranı (0-1)
  baz: Poz // ölçülen normal baş açısı (derece)
}

// Baş açısı (derece). yaw: sağa/sola, pitch: aşağı/yukarı (ikisi de işaretli)
export type Poz = { yaw: number; pitch: number }

type YuzSonuc = ReturnType<FaceLandmarker["detectForVideo"]>

const WASM_YOLU = "/wasm"
// FaceLandmarker başın gerçek 3B açısını verir: öne eğilince de doğru ölçer
const YUZ_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
const NESNE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite"

// Ayarlar: yanlış alarm ya da kaçırma olursa önce bunlarla oynayın
const YUZ_KAYIP_SN = 4        // yüz bu kadar saniye görünmezse uyarı (vücut görünürken)
const VUCUT_YOK_KARE = 3      // vücut bu kadar ardışık karede yoksa "masadan kalktı" (3 kare ≈ 0,75 sn)

// Yana bakma: açılar kalibrasyondaki duruşa göre ölçülür (öğrenci 40° eğikse o "düz" sayılır)
// Tek uzun bakış değil, kısa sürede SIK SIK yana bakmak uyarı verir
const YAN_DERECE = 20         // normal duruştan bu kadar derece sağa/sola dönünce "yana dönük" başlar
const YAN_BITIS_DERECE = 12   // bunun altına inince "öne döndü" sayılır (titremeyi önler)
const YAN_ONAY_KARE = 2       // yana bakış en az bu kadar ardışık karede sürmeli (2 kare ≈ 0,5 sn)
const YAN_DONUS_KARE = 2      // öne dönüş en az bu kadar ardışık karede sürmeli
const YAN_PENCERE_SN = 45     // bakışlar bu pencerede sayılır
const YAN_BAKIS_SAYI = 3      // pencerede en az bu kadar ayrı yana bakış olursa uyarı
const YAN_UZUN_SN = 10        // yedek: tek bir bakış bu kadar uzun sürerse de uyarı
const YAN_BEKLEME_SN = 30     // aynı uyarıyı tekrar vermeden önce bekleme

const BAS_PENCERE_SN = 10     // baş hareketi bu pencerede sayılır
const BAS_ESIK = 8            // aşağı/yukarı hareketin büyüklüğü, derece (küçültürsen hassaslaşır)
const BAS_HAREKET_SAYI = 4    // pencerede en az bu kadar yön değişimi (4 ≈ 2 kez aşağı-yukarı)
const BAS_BEKLEME_SN = 30     // aynı uyarıyı tekrar vermeden önce bekleme
const BAS_YUMUSATMA = 0.5     // 0-1 arası; küçüldükçe gürültü daha çok bastırılır

const TELEFON_PENCERE = 5     // son bu kadar karede...
const TELEFON_GEREKEN = 3     // ...en az bu kadarında telefon görülmeli
const TELEFON_SKOR = 0.3      // telefon için minimum güven skoru
const KISI_SKOR = 0.4         // kişi için minimum güven skoru
const TELEFON_BEKLEME_SN = 10 // aynı olayı tekrar yazmadan önce bekleme
const KARE_ARALIGI_MS = 250   // saniyede 4 analiz

// Kalibrasyon: öğrenci test pozisyonundayken (örn. masadaki kâğıda eğilmişken) ölçülür
const KALIBRASYON_MS = 4000    // ölçüm süresi
const KAL_YUZ_ORANI = 0.6      // yüz bu orandan az görünürse "yüz kayıp" uyarısı kapatılır
const KAL_KISI_ORANI = 0.5     // kişi bu orandan az görünürse kalibrasyon başarısız
const KAL_MAKS_EK_DERECE = 8   // normal duruştaki titremeye göre eşik en fazla bu kadar derece artar

const medyan = (d: number[]) => [...d].sort((x, y) => x - y)[Math.floor(d.length / 2)]

export class Kamera {
  private faceLandmarker: FaceLandmarker | null = null
  private objectDetector: ObjectDetector | null = null
  private stream: MediaStream | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private calisiyor = false
  private baslangic = 0
  private sonZaman = 0

  // Kayıt sadece kalibrasyondan sonra, basla() çağrılınca açılır
  private kayitAcik = false
  private kalOrnek: { yuz: boolean; kisi: boolean; poz: Poz | null }[] | null = null
  private baz: Poz = { yaw: 0, pitch: 0 } // test çözerkenki normal baş açısı
  private yanEsik = YAN_DERECE
  private yanBitisEsik = YAN_BITIS_DERECE
  private yuzKayipKapali = false     // test pozisyonunda yüz zaten görünmüyorsa

  /** Son ölçülen baş açısı, normal duruşa göre fark (ekranda göstermek / ayar yapmak için) */
  sonPoz: Poz | null = null

  private vucutYokKare = 0
  private kalktiBildirildi = false

  private yuzYokSn: number | null = null
  private yuzKayipBildirildi = false

  private yanDonuk = false          // şu an onaylanmış bir yana bakış var mı
  private yanAdayKare = 0           // yana bakış için ardışık kare sayacı
  private oneAdayKare = 0           // öne dönüş için ardışık kare sayacı
  private yanBaslangic: number | null = null
  private uzunBildirildi = false
  private yanBakislar: number[] = [] // penceredeki bakışların başlangıç saniyeleri
  private sonYanSn = -Infinity

  private pitchGecmis: { t: number; r: number }[] = []
  private pitchYumusak: number | null = null
  private sonBasSn = -Infinity

  private telefonGecmis: boolean[] = []
  private sonTelefonSn = -Infinity

  constructor(
    private video: HTMLVideoElement,
    private onOlay: (olay: Olay) => void
  ) {}

  async baslat() {
    try {
      const mp = await import("@mediapipe/tasks-vision")
      const vision = await mp.FilesetResolver.forVisionTasks(WASM_YOLU)

      // GPU bazı cihazlarda açılmıyor: o zaman CPU ile dene
      const olustur = async <T>(f: (delegate: "GPU" | "CPU") => Promise<T>) => {
        try {
          return await f("GPU")
        } catch (e) {
          console.warn("GPU açılamadı, CPU kullanılıyor:", e)
          return await f("CPU")
        }
      }

      this.faceLandmarker = await olustur((delegate) =>
        mp.FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: YUZ_MODEL, delegate },
          runningMode: "VIDEO",
          numFaces: 2,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputFacialTransformationMatrixes: true,
        })
      )
      this.objectDetector = await olustur((delegate) =>
        mp.ObjectDetector.createFromOptions(vision, {
          baseOptions: { modelAssetPath: NESNE_MODEL, delegate },
          runningMode: "VIDEO",
          scoreThreshold: Math.min(TELEFON_SKOR, KISI_SKOR),
          categoryAllowlist: ["cell phone", "person"],
        })
      )

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      })
      this.video.srcObject = this.stream
      await this.video.play()

      this.baslangic = performance.now()
      this.sonZaman = 0
      this.kayitAcik = false
      this.calisiyor = true
      this.sonrakiKare()
    } catch (e) {
      // Yarıda kalırsa kamera ve modeller açık kalmasın
      this.durdur()
      throw e
    }
  }

  // Öğrenci test pozisyonundayken çağrılır: o duruşu (eğiklik dahil) "normal" kabul eder
  kalibreEt(sureMs = KALIBRASYON_MS): Promise<Kalibrasyon> {
    this.kalOrnek = []
    return new Promise((coz) => {
      setTimeout(() => {
        const o = this.kalOrnek ?? []
        this.kalOrnek = null
        const n = Math.max(1, o.length)
        const yuzOrani = o.filter((x) => x.yuz).length / n
        const kisiOrani = o.filter((x) => x.kisi || x.yuz).length / n

        const pozlar = o.map((x) => x.poz).filter((x): x is Poz => x !== null)
        if (pozlar.length >= 4) {
          this.baz = {
            yaw: medyan(pozlar.map((p) => p.yaw)),
            pitch: medyan(pozlar.map((p) => p.pitch)),
          }
          // Normal duruşta kafa zaten biraz oynuyorsa eşiği o kadar gevşet
          const sapma = pozlar.map((p) => Math.abs(p.yaw - this.baz.yaw)).sort((x, y) => x - y)
          const ek = Math.min(KAL_MAKS_EK_DERECE, 2 * sapma[Math.floor(sapma.length * 0.9)])
          this.yanEsik = YAN_DERECE + ek
          this.yanBitisEsik = YAN_BITIS_DERECE + ek
        } else {
          this.baz = { yaw: 0, pitch: 0 }
          this.yanEsik = YAN_DERECE
          this.yanBitisEsik = YAN_BITIS_DERECE
        }
        this.yuzKayipKapali = yuzOrani < KAL_YUZ_ORANI

        const durum: Kalibrasyon["durum"] =
          kisiOrani < KAL_KISI_ORANI ? "kisi_yok" : yuzOrani < KAL_YUZ_ORANI ? "yuz_az" : "iyi"
        coz({ durum, yuzOrani, baz: { ...this.baz } })
      }, sureMs)
    })
  }

  // Kalibrasyondan sonra oturum başlarken çağrılır: süre sıfırlanır, uyarılar açılır
  basla() {
    this.baslangic = performance.now()
    this.vucutYokKare = 0
    this.kalktiBildirildi = false
    this.yuzDurumunuSifirla()
    this.yanBakislar = []
    this.sonYanSn = -Infinity
    this.sonBasSn = -Infinity
    this.telefonGecmis = []
    this.sonTelefonSn = -Infinity
    this.kayitAcik = true
  }

  // setInterval yerine: analiz uzun sürerse kareler üst üste binmesin
  private sonrakiKare() {
    if (!this.calisiyor) return
    this.timer = setTimeout(() => {
      const t0 = performance.now()
      this.kare()
      const gecen = performance.now() - t0
      if (!this.calisiyor) return
      this.timer = setTimeout(() => this.sonrakiKare(), Math.max(0, KARE_ARALIGI_MS - gecen))
    }, 0)
  }

  private kare() {
    if (!this.faceLandmarker || !this.objectDetector) return
    if (this.video.readyState < 2 || this.video.videoWidth === 0) return

    try {
      // MediaPipe zaman damgalarının kesin artan olmasını ister
      let simdi = performance.now()
      if (simdi <= this.sonZaman) simdi = this.sonZaman + 1
      this.sonZaman = simdi
      const t = (simdi - this.baslangic) / 1000 // ondalıklı saniye (hesaplar için)

      const yuzler = this.faceLandmarker.detectForVideo(this.video, simdi)
      const yuzVar = yuzler.faceLandmarks.length > 0
      const poz = yuzVar ? this.pozOlc(yuzler) : null
      this.sonPoz = poz && { yaw: poz.yaw - this.baz.yaw, pitch: poz.pitch - this.baz.pitch }

      const nesneler = this.objectDetector.detectForVideo(this.video, simdi).detections
      const telefonVar = nesneler.some((d) =>
        d.categories.some((c) => c.categoryName === "cell phone" && c.score >= TELEFON_SKOR)
      )
      const kisiVar = nesneler.some((d) =>
        d.categories.some((c) => c.categoryName === "person" && c.score >= KISI_SKOR)
      )

      // Kalibrasyon sırasında sadece ölç, uyarı verme
      if (this.kalOrnek) {
        this.kalOrnek.push({ yuz: yuzVar, kisi: kisiVar, poz })
        return
      }
      if (!this.kayitAcik) return

      // Yüz görünüyorsa kişi de oradadır (kameraya çok yakın olunca kişi tespiti kaçabilir)
      const vucutVar = kisiVar || yuzVar

      if (!vucutVar) {
        this.vucutYokKare++
        if (!this.kalktiBildirildi && this.vucutYokKare >= VUCUT_YOK_KARE) {
          this.kalktiBildirildi = true
          this.olay(t, "masadan_kalkti")
        }
        this.yuzDurumunuSifirla()
      } else {
        this.vucutYokKare = 0
        this.kalktiBildirildi = false
        this.yuzKontrol(poz, yuzVar, t)
      }

      this.telefonKontrol(telefonVar, t)
    } catch (e) {
      console.error("Kare analizi hatası:", e)
    }
  }

  // Yüzün 3B dönüş matrisinden baş açısı (derece)
  private pozOlc(yuzler: YuzSonuc): Poz | null {
    const m = yuzler.facialTransformationMatrixes?.[this.anaYuz(yuzler)]?.data
    if (!m || m.length < 16) return null
    // Matris sütun ya da satır öncelikli gelebilir: öteleme (büyük değerler) hangi tarafta, ona bak
    const sutunOncelikli =
      Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]) >=
      Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11])
    // Yüzün baktığı yön = dönüş matrisinin 3. sütunu
    const fx = sutunOncelikli ? m[8] : m[2]
    const fy = sutunOncelikli ? m[9] : m[6]
    const fz = m[10]
    const der = 180 / Math.PI
    return {
      // Yatay yön öne eğilmeden etkilenmez: 40° eğikken 30° sağa dönmek yine ≈30° çıkar
      yaw: Math.atan2(fx, fz) * der,
      pitch: Math.atan2(fy, Math.hypot(fx, fz)) * der,
    }
  }

  private olay(t: number, tur: OlayTuru) {
    this.onOlay({ saniye: Math.max(0, Math.round(t)), tur })
  }

  private yuzDurumunuSifirla() {
    this.yuzYokSn = null
    this.yuzKayipBildirildi = false
    this.yanDonuk = false
    this.yanAdayKare = 0
    this.oneAdayKare = 0
    this.yanBaslangic = null
    this.uzunBildirildi = false
    this.pitchGecmis = []
    this.pitchYumusak = null
  }

  // Birden fazla yüz varsa en büyüğü (kameraya en yakın) öğrencidir: indeksini döndürür
  private anaYuz(yuzler: YuzSonuc) {
    let en = 0
    let enAlan = -1
    yuzler.faceLandmarks.forEach((noktalar, i) => {
      let x0 = 1
      let x1 = 0
      let y0 = 1
      let y1 = 0
      for (const p of noktalar) {
        if (p.x < x0) x0 = p.x
        if (p.x > x1) x1 = p.x
        if (p.y < y0) y0 = p.y
        if (p.y > y1) y1 = p.y
      }
      const alan = (x1 - x0) * (y1 - y0)
      if (alan > enAlan) {
        enAlan = alan
        en = i
      }
    })
    return en
  }

  private yuzKontrol(poz: Poz | null, yuzVar: boolean, t: number) {
    // Bu karede baş yana dönük mü? (null = bu kareden karar çıkmıyor)
    let yanHam: boolean | null = null

    if (yuzVar) {
      this.yuzYokSn = null
      this.yuzKayipBildirildi = false

      if (poz) {
        // Sağa/sola: normal duruşa göre kaç derece döndü (eşik histerezisli)
        const fark = Math.abs(poz.yaw - this.baz.yaw)
        yanHam = this.yanDonuk ? fark > this.yanBitisEsik : fark > this.yanEsik

        // Aşağı/yukarı: sadece öne bakarken ölç
        if (!this.yanDonuk && !yanHam) this.basGecmisiEkle(t, poz.pitch)
      }
    } else if (this.yanDonuk) {
      // Baş çok dönünce yüz kaybolur: yana bakış devam ediyor sayılır, "yüz kayıp" sayılmaz
      yanHam = true
      this.yuzYokSn = null
    } else if (!this.yuzKayipKapali) {
      // Vücut görünüyor ama yüz yok
      if (this.yuzYokSn === null) this.yuzYokSn = t
      if (!this.yuzKayipBildirildi && t - this.yuzYokSn >= YUZ_KAYIP_SN) {
        this.yuzKayipBildirildi = true
        this.olay(this.yuzYokSn, "yuz_kayip")
      }
    }

    if (yanHam !== null) this.yanKontrol(yanHam, t)
    if (yuzVar) this.basHareketiKontrol(t)
  }

  private yanKontrol(yanHam: boolean, t: number) {
    if (!this.yanDonuk) {
      // Yeni bir yana bakış: birkaç kare sürerse onayla (anlık titremeleri sayma)
      this.yanAdayKare = yanHam ? this.yanAdayKare + 1 : 0
      if (this.yanAdayKare >= YAN_ONAY_KARE) {
        this.yanDonuk = true
        this.yanAdayKare = 0
        this.oneAdayKare = 0
        this.yanBaslangic = t - (YAN_ONAY_KARE - 1) * (KARE_ARALIGI_MS / 1000)
        this.uzunBildirildi = false
        this.yanBakisEkle(this.yanBaslangic, t)
      }
    } else {
      // Öne dönüş de birkaç kare sürmeli
      this.oneAdayKare = yanHam ? 0 : this.oneAdayKare + 1
      if (this.oneAdayKare >= YAN_DONUS_KARE) {
        this.yanDonuk = false
        this.oneAdayKare = 0
        this.yanBaslangic = null
        this.uzunBildirildi = false
        return
      }
      // Yedek kural: tek bakış çok uzun sürerse
      if (
        !this.uzunBildirildi &&
        this.yanBaslangic !== null &&
        t - this.yanBaslangic >= YAN_UZUN_SN &&
        t - this.sonYanSn >= YAN_BEKLEME_SN
      ) {
        this.uzunBildirildi = true
        this.sonYanSn = t
        this.yanBakislar = []
        this.olay(this.yanBaslangic, "yana_bakti")
      }
    }
  }

  private yanBakisEkle(baslangic: number, t: number) {
    this.yanBakislar.push(baslangic)
    while (this.yanBakislar.length && t - this.yanBakislar[0] > YAN_PENCERE_SN) {
      this.yanBakislar.shift()
    }
    if (this.yanBakislar.length >= YAN_BAKIS_SAYI && t - this.sonYanSn >= YAN_BEKLEME_SN) {
      const ilk = this.yanBakislar[0]
      this.sonYanSn = t
      this.yanBakislar = []
      this.uzunBildirildi = true // aynı bakış için ikinci kez uyarma
      this.olay(ilk, "yana_bakti")
    }
  }

  private basGecmisiEkle(t: number, r: number) {
    // Hafif yumuşatma: model titremesini hareket sanmasın
    this.pitchYumusak =
      this.pitchYumusak === null ? r : this.pitchYumusak + BAS_YUMUSATMA * (r - this.pitchYumusak)
    this.pitchGecmis.push({ t, r: this.pitchYumusak })
    while (this.pitchGecmis.length && t - this.pitchGecmis[0].t > BAS_PENCERE_SN) {
      this.pitchGecmis.shift()
    }
  }

  private basHareketiKontrol(t: number) {
    const g = this.pitchGecmis
    if (g.length < 12 || t - this.sonBasSn < BAS_BEKLEME_SN) return

    const ort = g.reduce((a, b) => a + b.r, 0) / g.length
    let yon = 0
    let say = 0
    for (const { r } of g) {
      const fark = r - ort
      if (fark > BAS_ESIK && yon !== 1) {
        if (yon === -1) say++
        yon = 1
      } else if (fark < -BAS_ESIK && yon !== -1) {
        if (yon === 1) say++
        yon = -1
      }
    }

    if (say >= BAS_HAREKET_SAYI) {
      this.sonBasSn = t
      this.pitchGecmis = []
      this.olay(t, "bas_hareketi")
    }
  }

  private telefonKontrol(telefonVar: boolean, t: number) {
    // Art arda kare şartı yerine "son N karenin çoğunda": tek kaçan kare sayacı sıfırlamasın
    this.telefonGecmis.push(telefonVar)
    if (this.telefonGecmis.length > TELEFON_PENCERE) this.telefonGecmis.shift()
    const gorulen = this.telefonGecmis.filter(Boolean).length
    if (gorulen >= TELEFON_GEREKEN && t - this.sonTelefonSn >= TELEFON_BEKLEME_SN) {
      this.sonTelefonSn = t
      this.telefonGecmis = []
      this.olay(t, "telefon")
    }
  }

  durdur() {
    this.calisiyor = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.stream?.getTracks().forEach((tr) => tr.stop())
    this.stream = null
    try {
      this.faceLandmarker?.close()
      this.objectDetector?.close()
    } catch {}
    this.faceLandmarker = null
    this.objectDetector = null
    this.video.srcObject = null
    this.sonPoz = null
  }
}
