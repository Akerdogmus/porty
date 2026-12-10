# Sürüm notları

Bu dosya Porty'nin sürümler arasındaki değişikliklerini listeler. Sürüm numaraları [Semantic Versioning](https://semver.org/lang/tr/) kurallarını izler.

## 0.2.1 - 2026-12-10

GitHub Releases'te yayınlanan ilk sürüm.

### Değişti

- Windows kurulum dosyası ve SHA-256 özeti artık GitHub Releases sayfasında yayınlanıyor.

### Güvenlik

- Porty'nin başlattığı araçlara (PowerShell, ssh, docker, Ollama) adı gizli bilgiye benzeyen ortam değişkenleri (API anahtarı, token, parola) artık aktarılmıyor.
- Sağlayıcıdan ve taramadan gelen hata iletileri arayüze ve loglara gitmeden önce anahtar görünümlü parçalardan arındırılıyor; Windows tarama hatasında ham komut satırı gösterilmiyor.
- Depoya gizli bilgi girmesini engelleyen denetim eklendi (`npm run check:secrets`, CI'da her gönderimde çalışır).
- `.gitignore` ve paket içeriği kuralları `.env`, anahtar ve sertifika dosyalarını açıkça dışarıda bırakıyor.

## 0.2.0 - 2026-11-30

### Eklendi

- **Ön yüz / API ayrımı.** Uygulama portları yoklanıp "Ön yüz" ya da "API" olarak etiketlenir. Ön yüzlerde sayfa başlığı gösterilir; API'lerde bulunursa "API belgelerini aç" ve "curl komutunu kopyala" düğmeleri çıkar. Yeni süzgeçler: Ön yüz, API.
- **Port etiketleri.** Her porta ad ve not verilebilir; liste, arama ve dışa aktarma bu adı kullanır.
- **Değişiklik takibi ve bildirim.** Açılan, kapanan ve ağa açık hale gelen portlar "Değişiklikler" listesinde tutulur; istenirse masaüstü bildirimi gösterilir.
- **Docker ayrıntısı.** Docker'ın yayınladığı portlarda konteyner adı, imajı ve compose projesi gösterilir; `docker stop` komutu kopyalanabilir.
- **Uzak sunucu taraması.** Linux sunucuları SSH üzerinden izlenebilir. Parola ya da anahtar saklanmaz, sunucuya bir şey kurulmaz.
- **Dışa aktarma.** Port listesi CSV ya da Markdown olarak kaydedilebilir.
- **Tek seferlik yönetici izni.** Yetki gerektiren bir süreci kapatırken yalnızca o işlem için izin istenir (Windows'ta UAC, Linux'ta polkit).
- Kurulum dosyası üretilirken SHA-256 özeti `dist/SHA256SUMS.txt` içine yazılır.
- MIT lisansı.

### Değişti

- "Yönetici olarak yeniden başlat" kaldırıldı; Porty artık her zaman standart izinlerle çalışır.
- Yerel asistan sunucusu her oturumda rastgele bir yerel portta başlatılır ve yalnızca Porty'nin kendi başlattığı sunucuya güvenilir. Yönetici modunda yerel asistan kapalıdır.
- Anthropic API seçiliyken ham komut satırları artık gönderilmez.
- Geliştirme anahtarları (`--smoke`, `PORTY_DEMO`) kurulu sürümde çalışmaz.
- Kurulum dosyasının adı `Porty-Setup-x.y.z.exe` oldu (boşluksuz).
- Hazır kurulum dosyası dağıtılmıyor; uygulama kaynak koddan çalıştırılır, isteyen kurulum dosyasını kendi üretir.

### Güvenlik

- Komut satırı maskelemesi genişletildi: veritabanı istemcilerinin kısa parola bayrakları, ortam değişkeni biçimindeki değerler, `Authorization` başlıkları, URL ve bağlantı dizgilerindeki parolalar, daha fazla token biçimi ve rastgele üretilmiş görünen uzun dizgiler.
- Süreç sonlandırmada kimlik doğrulaması ile sonlandırma tek adımda yapılır; PID'in başka bir sürece geçmesi durumunda işlem iptal edilir.
- Windows sistem araçları mutlak yolla System32'den çalıştırılır.
- Pencere başka bir adrese gidemez; IPC çağrıları yalnızca uygulamanın kendi sayfasından kabul edilir; tarayıcı izinleri reddedilir.
- Ayar dosyasındaki değerler yüklenirken doğrulanır; dosya yalnızca kullanıcının okuyabileceği izinle yazılır.
- Model adı yalnızca resmi kitaplık biçiminde olabilir.
- Sistem süreci adını taşıyıp Windows klasöründe olmayan süreçler korunmaz ve uyarıyla gösterilir.
- Electron fuses etkinleştirildi (`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, `--inspect` kapalı) ve asar bütünlük denetimi açıldı.

### Düzeltildi

- Portlar ekranında liste aşağı kaydırılamıyordu.

## 0.1.0 - 2026-11-09

İlk sürüm.

### Eklendi

- **Portlar.** Açık portların listesi: uygulama, durum (dinliyor, bağlı, boşta), dinlenen adres ve bağlantı geçmişi. Protokol, durum ve grup süzgeçleri; arama.
- **Gruplar.** VS Code, geliştirme, veritabanı ve servisler, Docker / WSL, tarayıcı, sistem ve diğer uygulamalar.
- **Ayrıntı kartı.** Komut satırının sade bir özeti, anlamlı parametreler, gelen ve giden bağlantılar; gizli görünen değerler maskelenir.
- **Bağlantılar.** Servis haritası ve aktif bağlantı listesi.
- **Boş port bulucu.** Çakışmayan, bağlanılabilen port önerileri ve port ayırma.
- **Süreç sonlandırma.** Kimlik doğrulamalı; sistem süreçleri korunur.
- **Asistan.** Yalnızca portlar ve ağ komutları konusunda yardım eden yerel model (Ollama) ya da isteğe bağlı Anthropic API.
- Windows kurulum dosyası ve kaldırıcı (NSIS); Linux için AppImage ve deb yapılandırması.
