import type { FaceDetector, ObjectDetector } from "@mediapipe/tasks-vision"

export type OlayTuru = "telefon" | "masadan_kalkti" | "yuz_kayip" | "yana_bakti" | "bas_hareketi"
export type Olay = { saniye: number; tur: OlayTuru }

type Yuzler = ReturnType<FaceDetector["detectForVideo"]>["detections"]

const WASM_YOLU = "/wasm"
const YUZ_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
const NESNE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite"

// Ayarlar: yanlış alarm ya da kaçırma olursa önce bunlarla oynayın
const YUZ_KAYIP_SN = 4        // yüz bu kadar saniye görünmezse uyarı (vücut görünürken)
const VUCUT_YOK_KARE = 2      // vücut bu kadar ardışık karede yoksa "masadan kalktı" (2 kare ≈ 0,5 sn)
const YAN_SURE_SN = 7         // baş bu kadar saniye yana dönük kalırsa uyarı
const YAN_ESIK = 0.35         // büyütürsen daha fazla dönmesi gerekir
const BAS_PENCERE_SN = 10     // baş hareketi bu pencerede sayılır
const BAS_ESIK = 0.05         // aşağı/yukarı hareketin büyüklüğü (küçültürsen hassaslaşır)
const BAS_HAREKET_SAYI = 4    // pencerede en az bu kadar yön değişimi (4 ≈ 2 kez aşağı-yukarı)
const BAS_BEKLEME_SN = 30     // aynı uyarıyı tekrar vermeden önce bekleme
const TELEFON_ARDISIK = 3     // telefon art arda kaç karede görülmeli
const TELEFON_BEKLEME_SN = 10 // aynı olayı tekrar yazmadan önce bekleme
const KARE_ARALIGI_MS = 250   // saniyede 4 analiz

export class Kamera {
  private faceDetector: FaceDetector | null = null
  private objectDetector: ObjectDetector | null = null
  private stream: MediaStream | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private baslangic = 0

  private vucutYokKare = 0
  private kalktiBildirildi = false

  private yuzYokSn: number | null = null
  private yuzKayipBildirildi = false

  private yanBaslangic: number | null = null
  private yanBildirildi = false
  private sonYanDonuktu = false

  private pitchGecmis: { t: number; r: number }[] = []
  private sonBasSn = -Infinity

  private telefonArdisik = 0
  private sonTelefonSn = -Infinity

  constructor(
    private video: HTMLVideoElement,
    private onOlay: (olay: Olay) => void
  ) {}

  async baslat() {
    const mp = await import("@mediapipe/tasks-vision")
    const vision = await mp.FilesetResolver.forVisionTasks(WASM_YOLU)

    this.faceDetector = await mp.FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: YUZ_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
    })
    this.objectDetector = await mp.ObjectDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: NESNE_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      scoreThreshold: 0.4,
      categoryAllowlist: ["cell phone", "person"],
    })

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480 },
      audio: false,
    })
    this.video.srcObject = this.stream
    await this.video.play()

    this.baslangic = performance.now()
    this.timer = setInterval(() => this.kare(), KARE_ARALIGI_MS)
  }

  private kare() {
    if (!this.faceDetector || !this.objectDetector) return
    if (this.video.readyState < 2) return

    try {
      const simdi = performance.now()
      const sn = Math.round((simdi - this.baslangic) / 1000)

      const yuzler = this.faceDetector.detectForVideo(this.video, simdi).detections
      const yuzVar = yuzler.length > 0
      const nesneler = this.objectDetector.detectForVideo(this.video, simdi).detections
      const telefonVar = nesneler.some((d) => d.categories[0]?.categoryName === "cell phone")
      const kisiVar = nesneler.some((d) => d.categories[0]?.categoryName === "person")

      // Yüz görünüyorsa kişi de oradadır (kameraya çok yakın olunca kişi tespiti kaçabilir)
      const vucutVar = kisiVar || yuzVar

      if (!vucutVar) {
        // Vücut ekrandan çıktı: hemen uyar
        this.vucutYokKare++
        if (!this.kalktiBildirildi && this.vucutYokKare >= VUCUT_YOK_KARE) {
          this.kalktiBildirildi = true
          this.onOlay({ saniye: sn, tur: "masadan_kalkti" })
        }
        this.yuzDurumunuSifirla()
      } else {
        this.vucutYokKare = 0
        this.kalktiBildirildi = false
        this.yuzKontrol(yuzler, yuzVar, sn, simdi)
      }

      this.telefonKontrol(telefonVar, sn)
    } catch (e) {
      console.error("Kare analizi hatası:", e)
    }
  }

  private yuzDurumunuSifirla() {
    this.yuzYokSn = null
    this.yuzKayipBildirildi = false
    this.yanBaslangic = null
    this.yanBildirildi = false
    this.sonYanDonuktu = false
    this.pitchGecmis = []
  }

  private yuzKontrol(yuzler: Yuzler, yuzVar: boolean, sn: number, simdi: number) {
    let yanDonuk = false

    if (yuzVar) {
      this.yuzYokSn = null
      this.yuzKayipBildirildi = false

      const kp = yuzler[0].keypoints
      if (kp && kp.length >= 4) {
        // Sıra: sağ göz, sol göz, burun, ağız
        const [sagGoz, solGoz, burun, agiz] = kp
        const gozMesafe = Math.abs(sagGoz.x - solGoz.x)
        const ortaX = (sagGoz.x + solGoz.x) / 2
        const ortaY = (sagGoz.y + solGoz.y) / 2

        // Sağa/sola dönme: burnun gözlerin ortasına göre yatay kayması
        if (gozMesafe > 0.001) {
          yanDonuk = Math.abs((burun.x - ortaX) / gozMesafe) > YAN_ESIK
        }

        // Aşağı/yukarı: burnun gözler ile ağız arasındaki dikey konumu
        const dikey = agiz.y - ortaY
        if (dikey > 0.001) this.basGecmisiEkle(simdi / 1000, (burun.y - ortaY) / dikey)
      }
      this.sonYanDonuktu = yanDonuk
    } else if (this.sonYanDonuktu) {
      // Baş çok dönünce yüz kaybolur: yana dönük sayılır, "yüz kayıp" sayılmaz
      yanDonuk = true
      this.yuzYokSn = null
    } else {
      // Vücut görünüyor ama yüz yok
      if (this.yuzYokSn === null) this.yuzYokSn = sn
      if (!this.yuzKayipBildirildi && sn - this.yuzYokSn >= YUZ_KAYIP_SN) {
        this.yuzKayipBildirildi = true
        this.onOlay({ saniye: this.yuzYokSn, tur: "yuz_kayip" })
      }
    }

    // Yana bakma süresi
    if (yanDonuk) {
      if (this.yanBaslangic === null) this.yanBaslangic = sn
      if (!this.yanBildirildi && sn - this.yanBaslangic >= YAN_SURE_SN) {
        this.yanBildirildi = true
        this.onOlay({ saniye: this.yanBaslangic, tur: "yana_bakti" })
      }
    } else {
      this.yanBaslangic = null
      this.yanBildirildi = false
    }

    if (yuzVar) this.basHareketiKontrol(sn)
  }

  private basGecmisiEkle(t: number, r: number) {
    this.pitchGecmis.push({ t, r })
    while (this.pitchGecmis.length && t - this.pitchGecmis[0].t > BAS_PENCERE_SN) {
      this.pitchGecmis.shift()
    }
  }

  private basHareketiKontrol(sn: number) {
    const g = this.pitchGecmis
    if (g.length < 12 || sn - this.sonBasSn < BAS_BEKLEME_SN) return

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
      this.sonBasSn = sn
      this.pitchGecmis = []
      this.onOlay({ saniye: sn, tur: "bas_hareketi" })
    }
  }

  private telefonKontrol(telefonVar: boolean, sn: number) {
    this.telefonArdisik = telefonVar ? this.telefonArdisik + 1 : 0
    if (this.telefonArdisik >= TELEFON_ARDISIK && sn - this.sonTelefonSn >= TELEFON_BEKLEME_SN) {
      this.sonTelefonSn = sn
      this.onOlay({ saniye: sn, tur: "telefon" })
    }
  }

  durdur() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.faceDetector?.close()
    this.objectDetector?.close()
    this.faceDetector = null
    this.objectDetector = null
    this.video.srcObject = null
  }
}