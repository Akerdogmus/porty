# Güvenlik

## Açık bildirme

Bir güvenlik açığı bulduysan lütfen herkese açık bir konu (issue) açma. Bunun yerine deponun **Security → Report a vulnerability** bölümünden özel bildirim gönder. Bildirimde şunlar işimizi kolaylaştırır:

- Porty sürümü ve işletim sistemi
- Açığın nasıl tetiklendiği (adımlar ya da kısa bir örnek)
- Olası etkisi

Bildirimlere elimizden geldiğince hızlı dönmeye çalışırız; bu gönüllü yürütülen bir projedir, yanıt süresi için söz veremeyiz.

## Kapsam

Porty yerelde çalışan bir masaüstü uygulamasıdır. Özellikle şu alanlardaki bulgular değerlidir:

- Süreç sonlandırma ve tek seferlik yönetici izni akışı
- Komut satırı maskelemesinden kaçan gizli değerler
- Uzak (SSH) tarama: adres doğrulaması, sunucudan gelen çıktının ayrıştırılması
- Arayüze giden verilerin kaçışlanması (süreç adı, komut satırı, sayfa başlığı gibi dışarıdan gelen metinler)
- Ayar dosyasının (`porty-data.json`) yüklenmesi

## Bilinen sınırlar

- Kurulum dosyası imzasızdır. İndirdiğin dosyayı yayın sayfasındaki `SHA256SUMS.txt` ile doğrula; yalnızca bu deponun Releases sayfasından indir.
- Komut satırı maskelemesi elden gelen en iyi çabadır; kusursuz değildir.
- Porty'yi elle yönetici (ya da root) olarak çalıştırmak önerilmez.

Alınan güvenlik önlemlerinin ayrıntısı [docs/GELISTIRME.md](docs/GELISTIRME.md) dosyasındadır.
