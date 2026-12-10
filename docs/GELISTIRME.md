# Porty: geliştirme ve teknik notlar

Bilgisayarındaki (ya da sunucundaki) portların neye hizmet ettiğini, kime bağlı olduğunu ve hangilerinin boş olduğunu gösteren masaüstü ağ analiz uygulaması. Windows ve Linux'ta çalışır (Electron).

## Geliştirme

```bash
npm install
npm start          # uygulamayı aç
npm test           # birim testleri
npm run smoke      # pencereyi açıp her ekranın görüntüsünü alır (--smoke-out=<klasör>)
```

## Paketleme

```bash
npm run dist:win     # dist/Porty-Setup-x.y.z.exe  (NSIS: installer + uninstaller)
npm run dist:linux   # dist/*.AppImage ve *.deb   (Linux makinede çalıştır)
```

## Yeni sürüm çıkarırken

1. `npm version x.y.z --no-git-tag-version`
2. `CHANGELOG.md` dosyasına sürüm bölümünü ekle.
3. `README.md` içindeki sürüm rozetini güncelle.
4. Arayüz değiştiyse ekran görüntülerini yenile (`promo/` altındaki örnek veriyle, bkz. aşağıdaki smoke komutu) ve `docs/screenshots/` içine kopyala.
5. `npm test` ve `npm run check:secrets`, ardından `npm run dist:win`.
6. Değişiklikleri gönder, sonra yayını oluştur: `gh release create vX.Y.Z dist/Porty-Setup-X.Y.Z.exe dist/SHA256SUMS.txt --title "Porty X.Y.Z" --notes-file <notlar>`. Yayına yalnızca o commit'ten üretilmiş kurulum dosyası eklenir.

## Yapı

| Klasör | Görev |
|---|---|
| `src/main/scanner/` | Platforma özel tarama: Windows (PowerShell cmdlet'leri), Linux (`ss` + `/proc`) |
| `src/main/analyze.js` | Ham soketleri port satırlarına, bağlantılara ve servis haritasına çevirir |
| `src/main/describe.js` | "Bu port neye hizmet ediyor?" tahmini |
| `src/main/tracker.js` | Boşta kalma süresi ve bağlantı geçmişi |
| `src/main/actions.js` | Süreç sonlandırma (PID doğrulamalı, tek seferlik yönetici izni), port yoklama, güvenli URL açma |
| `src/main/cmdparse.js` | Komut satırını sade özete çevirir, gizli değerleri maskeler |
| `src/main/group.js` | Portları gruplara ayırır (VS Code, geliştirme, veritabanı, Docker, sistem...) |
| `src/main/webprobe.js` | Ön yüz / API ayrımı için yerel `GET /` yoklaması |
| `src/main/docker.js` | `docker ps` çıktısından konteyner ayrıntısı |
| `src/main/remote.js` | SSH ile uzak Linux sunucu taraması |
| `src/main/changes.js` | Taramalar arası port değişiklikleri ve bildirim |
| `src/main/exporter.js` | CSV / Markdown dışa aktarma |
| `src/main/assistant.js`, `localllm.js` | Port asistanı: konu koruması, yerel model (Ollama) ve isteğe bağlı Anthropic API |
| `src/main/store.js` | Ayarlar, etiketler, sunucular (doğrulanarak yüklenen JSON) |
| `src/renderer/` | Arayüz (düz HTML/CSS/JS, çevrimdışı yazı tipleri) |

## Notlar

- Port başına bayt/saniye sayacı Windows ve Linux'ta yoktur; "trafik" yerine bağlantı sayısı izlenir. "Boşta" = Porty açıkken ayarlanan süre boyunca hiç bağlantı almamış servis.
- Porty standart kullanıcı izinleriyle çalışır. Başka bir kullanıcıya ya da sisteme ait bir süreci kapatmak istediğinde yalnızca o işlem için yönetici izni ister (Windows'ta UAC, Linux'ta polkit); uygulamanın kendisi yükseltilmez. Başka kullanıcıların süreçlerinin komut satırı ve yolu standart izinlerle görünmeyebilir.
- Ayarlar ve port rezervasyonları kullanıcı veri klasöründe `porty-data.json` olarak saklanır.

## Asistan

Sağ alttaki **Asistan** düğmesi, yalnızca portlar, süreçler ve ağ komutları konusunda yardım eden küçük bir sohbet açar. Komut çalıştırmaz, yalnızca öneri verir.

- **Yerel model (varsayılan):** Bu bilgisayardaki [Ollama](https://ollama.com/download) ile küçük bir model çalışır. API anahtarı gerekmez, veri bilgisayardan çıkmaz. Porty, Ollama'yı her oturumda rastgele seçtiği boş bir yerel portta (yalnızca 127.0.0.1) kendisi başlatır ve kapanırken durdurur; 11434'e dokunmaz ve yalnızca kendi başlattığı sunucuyla konuşur. Yönetici/root modunda yerel model başlatılmaz. Önerilen model `gemma3n:e2b` (etkin 2B, yaklaşık 5,6 GB); ilk kullanımda panelden tek tıkla indirilir, Ayarlar > Asistan'dan başka model seçilebilir.
- **Anthropic API (isteğe bağlı):** Ayarlar > Asistan'dan anahtar girilir; anahtar işletim sisteminin şifreleme deposunda saklanır.
- Konu dışı sorular (ör. yemek tarifi) modele hiç gönderilmeden kod tarafında reddedilir.
- Bir portun ayrıntı kartındaki **Asistana sor** düğmesi o portu odak olarak verir.

## Gruplar

Portlar VS Code, Geliştirme, Veritabanı ve servisler, Docker/WSL, Tarayıcı, Sistem ve Diğer uygulamalar olarak gruplanır. Tarama sıklığı varsayılan 15 sn'dir (Ayarlar'dan 5-60 sn).

## Ön yüz / API ayrımı

Porty, bu bilgisayardaki uygulama portlarına (Geliştirme, Diğer uygulamalar, Docker/WSL ve VS Code yönlendirmeleri) bir kez `GET /` isteği atar ve yanıta göre satırı etiketler:

- **Ön yüz:** HTML sayfası dönüyor. Sayfa başlığı gösterilir, **Tarayıcıda aç** düğmesi çıkar.
- **API:** HTTP konuşuyor ama sayfa sunmuyor. Bilinen adreslerde (`/docs`, `/swagger`, `/api-docs`, `/redoc`...) API belgesi varsa **API belgelerini aç** düğmesi, ayrıca **curl komutunu kopyala** düğmesi çıkar.

Sistem ve veritabanı portları yoklanmaz, başka bilgisayarlara istek atılmaz, yönlendirmeler yalnızca aynı port içinde izlenir. Ayarlar'dan kapatılabilir.

## Etiketler, değişiklikler, dışa aktarma

- **Etiket:** Bir portun ayrıntı kartında ad ve not verilebilir ("8020 = Mağaza ön yüz"). Liste, arama ve dışa aktarma bu adı kullanır. Etiket port numarasına bağlıdır; süreç yeniden başlasa da kalır.
- **Değişiklikler:** Porty açıkken açılan, kapanan ve ağa açık hale gelen portlar Portlar ekranındaki **Değişiklikler** listesinde tutulur. Ayarlar'dan masaüstü bildirimi seçilir: kapalı, yalnızca ağa açık portlar (varsayılan) ya da yeni açılan tüm portlar.
- **Dışa aktar:** O an süzgece uyan portlar CSV ya da Markdown olarak kaydedilir. Dosyanın yeri işletim sisteminin kaydetme penceresinden seçilir.
- **Docker:** Docker'ın yayınladığı portlarda süreç adı yerine konteyner adı, imajı ve compose projesi gösterilir (`docker ps` ile, salt-okunur). Ayrıntı kartından `docker stop <konteyner>` komutu kopyalanabilir.

## Uzak sunucu (SSH)

Kenar çubuğundaki **Makine değiştir** ile bir Linux sunucu eklenip izlenebilir (`kullanici@sunucu` ya da `~/.ssh/config` takma adı).

- Bağlantı bu bilgisayardaki OpenSSH istemcisiyle kurulur. Porty parola ya da anahtar saklamaz ve sormaz (`BatchMode`); SSH anahtarı ya da ssh-agent gerekir ve sunucuya daha önce terminalden bağlanılmış (anahtarı onaylanmış) olmalıdır.
- Sunucuda her taramada yalnızca okuma yapan sabit bir betik çalışır: `ss` ve `/proc`. Sunucuya hiçbir şey kurulmaz. `ss` (iproute2) kurulu olmalıdır.
- Süreç sonlandırma sunucuda `kill -TERM` ile, bağlanılan kullanıcının yetkisiyle yapılır; `sudo` kullanılmaz. Sistem süreçleri ve `sshd` korunur.
- Uzak sunucuda çalışmayanlar: tarayıcıda açma, dosya konumu, ön yüz / API yoklaması ve Docker ayrıntısı. Boş port bulucu, bağlanmayı deneyemediği için yalnızca son taramaya bakar.
- Yalnızca Linux sunucular desteklenir.

## Güvenlik

- Arayüz korumalı alanda (sandbox, contextIsolation) çalışır; ağa erişemez (CSP), başka sayfaya gidemez, yalnızca sabit IPC çağrılarını kullanır. Ana süreç her çağrıda göndereni doğrular.
- Sistem araçları (`taskkill`, `where`, PowerShell) mutlak yolla System32'den çalıştırılır; hiçbir komut kabuk üzerinden kurulmaz.
- Komut satırlarındaki gizli değerler maskelenir: adı gizli görünen parametreler, bilinen token biçimleri, URL ve bağlantı dizgilerindeki parolalar, veritabanı istemcilerinin kısa bayrakları ve rastgele üretilmiş görünen uzun dizgiler. Bu elden gelen en iyi çabadır, kusursuz değildir; kısa ve sıradan görünen bir parola adı gizli olmayan bir parametrede kaçabilir. Anthropic API seçiliyse ham komut satırı hiç gönderilmez.
- Süreç sonlandırmadan önce taze bir taramayla süreç adı ve başlangıç zamanı doğrulanır; ardından aynı denetim sonlandırmayla tek adımda bir kez daha yapılır (PID'in başka bir sürece geçmesi durumunda işlem iptal edilir). Windows sistem süreçleri korunur. Sistem süreci adı taşıyıp Windows klasöründe olmayan süreçler korunmaz ve uyarıyla gösterilir.
- Yönetici izni yalnızca tek bir sonlandırma için istenir ve yalnızca System32'deki PowerShell yükseltilir; içine tam sayı PID ile biçimi denetlenmiş zaman damgasından başka bir şey gömülmez.
- Kurulu sürümde geliştirme anahtarları (`--smoke`, `PORTY_DEMO`) çalışmaz; Electron fuses ile `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` ve `--inspect` kapalıdır, asar bütünlüğü doğrulanır.
- Uzak tarama: SSH adresi biçimi doğrulanır ve `--` sonrasında verilir (ssh seçeneği olarak yorumlanamaz); bağlantıda port yönlendirme, agent yönlendirme ve yerel komut kapalıdır. Sunucudan gelen çıktı yalnızca metin olarak ayrıştırılır.
- Dışa aktarılan CSV'de `=`, `+`, `-`, `@` ile başlayan hücreler formül sayılmasın diye kaçışlanır.
- **Bilinen sınırlar:** Kurulum dosyası imzasızdır, Windows SmartScreen uyarı gösterir. `npm run dist:win` dosyanın SHA-256 özetini `dist/SHA256SUMS.txt` içine yazar; ikisi birlikte GitHub Releases'te yayınlanır. Porty'yi elle "Yönetici olarak çalıştır" ile ya da Linux'ta root olarak başlatmak önerilmez (Linux'ta Chromium korumalı alanını kapatmayı gerektirir); bu modda yerel asistan kapalıdır.

Üretilen dosyanın özetini görmek için (Windows):

```
certutil -hashfile "Porty-Setup-x.y.z.exe" SHA256
```

## Lisans

[MIT](../LICENSE)
