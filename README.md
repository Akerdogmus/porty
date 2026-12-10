<div align="center">

<img src="build/icon.png" alt="Porty logosu" width="112">

# Porty

**Hangi port neye hizmet ediyor, kime bağlı, hangisi boş?**

Bilgisayarındaki ve sunucularındaki açık portları tek ekranda gösteren masaüstü uygulaması.

[![Testler](https://github.com/Akerdogmus/porty/actions/workflows/ci.yml/badge.svg)](https://github.com/Akerdogmus/porty/actions/workflows/ci.yml)
![Sürüm](https://img.shields.io/badge/s%C3%BCr%C3%BCm-0.2.1-B7F04A)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20(deneysel)-6CB6FF)
[![Lisans](https://img.shields.io/badge/lisans-MIT-B39DFF)](LICENSE)
[![Claude Code ile geliştirildi](https://img.shields.io/badge/Claude%20Code-ile%20geli%C5%9Ftirildi-FFB347)](#emeği-geçenler-ve-uyarı)

[**İndir**](https://github.com/Akerdogmus/porty/releases/latest) · [Neler yapar](#neler-yapar) · [Ekran görüntüleri](#ekran-görüntüleri) · [Kurulum](#kurulum) · [Kullanım](#kullanım) · [Veri ve gizlilik](#veri-ve-gizlilik) · [Sürüm notları](CHANGELOG.md)

</div>

![Portlar ekranı](docs/screenshots/ports.png)

Çok sayıda servis çalıştıran geliştiriciler için: neyin nerede dinlediğini, kimin kime bağlandığını ve yeni projen için hangi portun uygun olduğunu bir bakışta görürsün.

## Tanıtım videosu

https://github.com/user-attachments/assets/b0cdeb71-f6be-42c1-a53b-9c7c7960d584

> [!NOTE]
> Porty, yapay zekâ ile geliştirilmiş bir uygulamadır. Kullanmadan önce [Emeği geçenler ve uyarı](#emeği-geçenler-ve-uyarı) bölümünü oku.

## Neler yapar

| | Özellik | Ne sağlar |
|:-:|---|---|
| 🔎 | **Her portu tanır** | Portu hangi uygulamanın açtığını, ne çalıştırdığını ve ağa açık olup olmadığını sade bir dille söyler. Portlar türüne göre gruplanır: VS Code, geliştirme sunucuları, veritabanları, Docker, tarayıcı, sistem. |
| 🧭 | **Ön yüz mü, API mi ayırır** | Sayfa sunan portlar "Ön yüz", sunmayanlar "API" olarak etiketlenir. Ön yüzü tarayıcıda, API'nin belgelerini (`/docs`, `/swagger`) tek tıkla açarsın. |
| 🏷️ | **Kendi adlarını verirsin** | "8020 = Mağaza ön yüz" gibi bir ad ve not yaz; liste artık senin adlarınla görünür. |
| 🕸️ | **Bağlantıları haritalar** | Hangi servisin hangisine bağlandığını bir servis haritasında gösterir. |
| 🎯 | **Boş port önerir** | Yeni projen için çakışmayan, gerçekten bağlanılabilen portları bulur; istersen ayırırsın. |
| 🧹 | **Gereksiz servisleri kapatır** | Uzun süredir bağlantı almayan servisleri "boşta" olarak işaretler; süreci uygulamadan sonlandırabilirsin. |
| 🔔 | **Değişiklikleri haber verir** | Yeni bir port açıldığında ya da bir port ağa açık hale geldiğinde bildirim gösterir. |
| 🐳 | **Docker'ı çözer** | Docker'ın yayınladığı portlarda konteyner adını, imajını ve compose projesini gösterir. |
| 🖥️ | **Sunucularını da izler** | Linux sunucularını SSH üzerinden aynı ekranda görürsün; parola saklamaz, sunucuya bir şey kurmaz. |
| 📤 | **Dışa aktarır** | Port listesini CSV ya da Markdown olarak kaydeder. |
| 🤖 | **Yerel bir asistanı var** | Portlar ve ağ komutları hakkında soru sorabileceğin, bilgisayarında çalışan küçük bir yapay zekâ modeli. |

## Ekran görüntüleri

| Ayrıntı kartı | Servis haritası |
|---|---|
| ![Ayrıntı kartı](docs/screenshots/detail.png) | ![Bağlantılar](docs/screenshots/connections.png) |
| Ne çalışıyor, kim bağlı, etiket ve hızlı eylemler | Kim kime bağlı |

| Uzak sunucu | Boş port bulucu |
|---|---|
| ![Makine değiştir](docs/screenshots/hosts.png) | ![Boş port bulucu](docs/screenshots/free.png) |
| Bu bilgisayar ya da SSH ile bir Linux sunucu | Yeni projen için uygun portlar |

Ekran görüntülerindeki veriler örnektir.

## Kurulum

### Windows: kurulum dosyasıyla

1. [Releases](https://github.com/Akerdogmus/porty/releases/latest) sayfasından `Porty-Setup-x.y.z.exe` dosyasını indir.
2. Dosyayı çalıştır. Kurulum dosyası imzasız olduğu için Windows SmartScreen uyarı gösterir: **Ek bilgi → Yine de çalıştır**.
3. Kurulum yönetici izni istemez; kaldırıcı da birlikte kurulur. Yeni sürümü eskisinin üzerine kurabilirsin, ayarların korunur.

İndirdiğin dosyanın değiştirilmediğini, aynı sayfadaki `SHA256SUMS.txt` ile karşılaştırarak doğrulayabilirsin:

```
certutil -hashfile Porty-Setup-x.y.z.exe SHA256
```

Asistanı kullanmak istersen ayrıca [Ollama](https://ollama.com/download) kurulu olmalıdır; Porty'nin geri kalanı onsuz çalışır.

### Kaynak koddan çalıştırmak

**Gerekenler:** [Node.js](https://nodejs.org/) 22 ya da üstü ve [Git](https://git-scm.com/).

```bash
git clone https://github.com/Akerdogmus/porty.git
cd porty
npm install
npm start
```

Güncellemek için depo klasöründe `git pull` ve ardından `npm install` yeterlidir. Kurulum dosyasını kendin üretmek istersen `npm run dist:win` komutu `dist` klasöründe dosyayı ve SHA-256 özetini oluşturur.

### Linux

Linux desteği deneyseldir: tarama kodu test edilmiştir, ancak uygulama henüz gerçek bir Linux masaüstünde denenmemiştir ve hazır paket yayınlanmaz. Kaynak koddan aynı komutlarla çalışır; sistemde `ss` (iproute2) kurulu olmalıdır.

## Kullanım

- **Portlar:** uygulama açılınca açık portları listeler ve belirli aralıklarla yeniden tarar. Bir porta tıklayınca
  ayrıntı kartı açılır: ne çalışıyor, kim bağlı, etiket ve hızlı eylemler.
- **Asistan:** sağ alttaki düğme yalnızca portlar, süreçler ve ağ komutları hakkında yardım eder; başka konulara cevap
  vermez ve komut çalıştırmaz. Önerilen model `gemma3n:e2b` (yaklaşık 5,6 GB) ilk kullanımda panelden tek tıkla
  indirilir. Küçük bir model olduğu için ayrıntılarda hata yapabilir; verdiği port ve PID numaralarını listeden
  kontrol et.
- **Uzak sunucu:** kenar çubuğundaki **Makine değiştir** ile bir Linux sunucu ekle (`kullanici@sunucu` ya da
  `~/.ssh/config` takma adı). Sunucuya daha önce terminalden bağlanmış olman gerekir.

## Veri ve gizlilik

- **Hangi verileri okur:** bu bilgisayardaki açık portlar, onları açan süreçler ve komut satırları. Komut
  satırlarındaki parola, token ve anahtar görünümlü değerler ekranda ve asistana giden veride maskelenir. Bu elden
  gelen en iyi çabadır, kusursuz değildir.
- **Veriler nerede durur:** ayarlar ve port etiketleri kullanıcı veri klasöründe. Porty hiçbir yere veri göndermez.
- **Ağ erişimi:** ön yüz / API ayrımı için istek yalnızca bu bilgisayardaki uygulama portlarına atılır; Ayarlar'dan
  kapatılabilir. Tek dış bağlantı, kendi isteğinle Anthropic API'yi seçip asistana soru sormandır; o durumda port
  listesi gönderilir, ham komut satırları gönderilmez.
- **Uzak sunucu:** bağlantı bilgisayarındaki OpenSSH istemcisiyle, senin SSH anahtarın ya da ssh-agent üzerinden
  kurulur. Porty parola ya da anahtar saklamaz ve sormaz; sunucuya hiçbir şey kurulmaz, yalnızca okuma yapan sabit bir
  betik çalışır.
- **Yetki:** standart izinlerle çalışır. Başka bir kullanıcıya ya da sisteme ait bir süreci kapatmak istediğinde
  yalnızca o işlem için yönetici izni ister. Sonlandırmadan hemen önce sürecin hâlâ aynı süreç olduğu doğrulanır;
  Windows sistem süreçleri korunur.

## Bilinen sınırlar

- Kurulum dosyası imzasızdır; Windows SmartScreen uyarı gösterir. İndirdiğin dosyayı `SHA256SUMS.txt` ile doğrula.
- Port başına trafik (bayt/saniye) ölçülmez; bağlantı sayısı izlenir. "Boşta", Porty açıkken belirlenen süre boyunca
  hiç bağlantı almamış servis demektir.
- Başka kullanıcılara ya da sisteme ait süreçlerin komut satırı ve yolu görünmeyebilir.
- Uzak tarama yalnızca Linux sunucularda çalışır. Uzak sunucuda tarayıcıda açma, dosya konumu, ön yüz / API ayrımı ve
  Docker ayrıntısı yoktur.

## Sürüm ve destek

Sürüm notları [CHANGELOG.md](CHANGELOG.md) dosyasındadır. Hata ve öneri için [Issues](../../issues) sayfasını kullan. Güvenlik açıkları için [SECURITY.md](SECURITY.md) dosyasına bak.

Geliştiriciler ve uygulamayı kuracak yöneticiler için teknik ayrıntılar [TEKNIK.md](TEKNIK.md) dosyasındadır.

## Emeği geçenler ve uyarı

Porty, [Claude Code](https://claude.com/claude-code) (Anthropic) kullanılarak "vibe coding" yöntemiyle geliştirildi: ne istendiği sohbetle anlatıldı; tasarımı, kodu, testleri, güvenlik incelemesini ve bu belgeleri büyük ölçüde yapay zekâ üretti.

**Kullanmadan önce bilmen gerekenler:**

- **Kod yapay zekâ tarafından yazıldı** ve satır satır bir insan incelemesinden geçmedi. Otomatik testler ve yapay zekâ ile yapılmış bir güvenlik incelemesi var; bunlar bağımsız bir uzman denetiminin yerini tutmaz.
- **Porty sisteminde gerçek işlemler yapar:** süreçleri sonlandırabilir, yerel portlara istek atar, SSH ile sunuculara bağlanıp komut çalıştırır. Önemli bir sistemde kullanmadan önce ne yaptığını anla ve mümkünse kodu gözden geçir.
- **Gösterdiği bilgiler yanlış ya da eksik olabilir.** Bir süreci kapatmak gibi geri alınamayan kararları yalnızca Porty'nin gösterdiğine dayanarak verme. Asistanın önerdiği komutları çalıştırmadan önce kontrol et.
- **Her ortamda denenmedi.** Geliştirme tek bir Windows 11 makinesinde yapıldı. Linux sürümü, kurulum dosyası ve uzak sunucu taraması gerçek kullanımda sınırlı ölçüde ya da hiç denenmedi.
- **Garanti yoktur.** Yazılım [MIT lisansı](LICENSE) kapsamında "olduğu gibi" sunulur; kullanımından doğan sonuçların sorumluluğu kullanıcıya aittir.

Bir hata ya da güvenlik sorunu görürsen bildirmen projeye en büyük katkıdır.

**Kullanılan açık kaynak bileşenler:** [Electron](https://www.electronjs.org/), [Inter](https://rsms.me/inter/) ve [JetBrains Mono](https://www.jetbrains.com/lp/mono/) yazı tipleri (SIL Open Font License). Asistan isteğe bağlı olarak [Ollama](https://ollama.com/) ile çalışır.

## Lisans

[MIT](LICENSE)
