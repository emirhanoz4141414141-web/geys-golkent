# E-GÖLKENT — Merkezi bildirim sistemi (güvenli ön sürüm)

## Kapsam
- Yeni veli veya personel başvurusu: aktif süper yönetici ve Talep & Şikâyet görüntüleme yetkili aktif yöneticiler. Kişi olarak şikâyet edilen yöneticiye ve kendi başvurusuna bildirim yok.
- Yönetimin **kamuya açık olmayan, başvuru sahibine verilen** cevabı: yalnızca o personel hesabına. Veli cevabı ve yönetim içi notlar bildirim üretmez. Veli kod/TC ile mevcut girişini ve cevap görüntülemesini aynen sürdürür.
- Duyuru: yayımlanmış duyurunun hedef kitlesindeki aktif kurum hesapları. Yönetici hedefi süper yöneticiyi de kapsar.
- Dijital kaynak: yayımlanmış dosyanın mevcut RLS erişim kapsamı. Seçili öğretici listesi aynı işlemde kaydedildikten sonra hesaplanır.
- Bildirim metinleri kilit ekranında geneldir; konu, kişi, öğrenci, dosya adı, cevap veya şikâyet metni bulunmaz.
- Bildirime tıklanınca alıcının kendi görünür bildirim satırı doğrulanır, ilgili modüle ve kayda yönlendirilir. Yetki değişirse bildirim gizlenir ve kuyruk gönderimi iptal edilir.
- Cihaz bağlantısı aktif Supabase oturumuna bağlıdır. Yerel çıkış cihazı kapatır, diğer cihazlardan çıkış yapmaz. Kullanıcı cihaz bazında telefon bildirimini kapatabilir.
- Süper yöneticinin merkezinde servis kabulü, bekleyen, başarısız/iptal ve bağlı cihaz sayısı görünür. Sağlayıcı kabulü cihazın bildirimi mutlaka gösterdiği anlamına gelmez.

## Yayına alma öncesi
1. Önizleme derlemesini ve izole PostgreSQL güvenlik testlerini doğrula. Gerçek öğrenci/veli verisiyle deneme yapma.
2. Android Chrome ve iOS 16.4+ Safari ana ekrana eklenmiş PWA üzerinde test hesabıyla izin, kilit ekranı, arka plan, tıklama, çıkış ve diğer hesaba geçişi test et. Kurum ana ekran PWA kullanır; mağaza paketi gerekmez. Bildirim merkezindeki cihaz bazlı test düğmesi güvenli bir deneme sağlar.
3. Vercel'in mevcut Pro takımında dakikalık cron kullanılabilir. Kuyrukta nominal olarak bir dakika civarı beklenebilir; tarayıcı, işletim sistemi, ağ veya sağlayıcı gecikmelerinde süre garanti edilemez. Cron yalnızca production çalışır; önizleme dispatch her koşulda kapalıdır.
4. Kullanıcı onayı sonrası mevcut veritabanında yedek al, eklemeli migration'ı bir kere uygula ve Supabase advisor/izin testlerini çalıştır. Mevcut `notifications` tablosuna dokunulmaz.
5. Vercel production ortamında güvenli değişkenler: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (VAPID public key), `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT` (kurumun geçerli mailto: veya HTTPS iletişim adresi), `NOTIFICATION_WORKER_SECRET` (yalnızca server, 32 rastgele bayt base64url; SHA-256 özeti eg_notification.worker_config tablosuna kaydedilir), `CRON_SECRET` (rastgele uzun secret). VAPID çiftini güvenli ortamda üret ve anahtarları doğrudan secret yöneticisine gir; repoya veya sohbet mesajına yazma. `EG_NOTIFICATION_PUSH_ENABLED=0` ile ilk kontrollü yayını al; cihaz ve izin testleri tamamlandığında `1` yaparak worker'ı aç. VAPID anahtarını değiştirmek mevcut abonelikleri yeniden etkinleştirmeyi gerektirir.
6. Yetkisiz HTTP çağrısı 401 vermeli; worker yalnızca ayrı, sınırlı kimlik doğrulamalı bildirim-kuyruğu RPC'lerini kullanır; service-role anahtarı gerekmez. Hata oranlarını ve kuyruk birikimini kontrol et. Üretim ilk aşamada 40 gönderim/dakika işler; gerekirse kapasiteyi ölçerek artır.
7. Veli arayüzüne hiç yeni izin veya bildirim merkezi eklenmediğini, veli başvuru ve cevaplarının aynen çalıştığını ve ikinci öğreticinin birinci öğreticinin cevabını göremediğini test et.

## Testler
- `npm run test:notifications`: saf protokol ve güvenlik kuralları.
- GitHub Actions: bağımsız PostgreSQL 17 fixture, migration ve yetki/teslimat testleri. CI gerçek kurum veritabanına bağlanmaz.
- Vercel önizleme: Next.js derleme doğrulaması; üretime terfi edilmez.
- Fiziksel cihaz testleri ve üretim Supabase RLS denemesi yapılmadan "tamamlandı" sayılmaz.

## Geri dönüş
Önce `EG_NOTIFICATION_PUSH_ENABLED=0` ve eski uygulama deployment'ına dönüş. Böylece telefon gönderimi durur. Yeni inbox/cihaz/kuyruk tabloları akıştan ayrıdır. Gerekirse yalnızca `central_notice_*` trigger'larını devre dışı bırakmak işlemlerin bildirim üretmesini durdurur; veri silmeden önce ayrı onay alınmalıdır.
