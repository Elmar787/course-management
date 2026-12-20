# Course Management

Kurs mərkəzi üçün veb idarəetmə sistemi: tələbələr, müəllimlər, kurslar, qeydiyyatlar, ödənişlər, hesabatlar.
Əvvəlki WinForms (C# + SQL Server) layihəsinin veb versiyasıdır: eyni cədvəllər və bölmələr, amma brauzerdə işləyir, PostgreSQL istifadə edir və Docker ilə qaldırılır.

## Texnologiyalar
| Hissə | Texnologiya |
|---|---|
| Frontend | HTML, CSS, vanilla JavaScript (framework yoxdur), nginx konteynerində |
| Backend | Node.js 20 + Express (REST API), `pg`, `bcryptjs`, `express-rate-limit` |
| Baza | PostgreSQL 16 (ayrıca VM-də) |
| Çatdırılma | Docker, Docker Compose, Cloudflare (DNS + HTTPS) |

## Qovluq strukturu
```
db/init.sql            PostgreSQL sxemi + fənn siyahısı
backend/src/server.js  bütün API (validasiya, müəllim şifrəsi, hesabatlar)
backend/Dockerfile
frontend/public/       index.html, style.css, app.js, i18n.js (AZ/EN mətnlər)
frontend/nginx.conf    statik fayllar + /api → backend
frontend/Dockerfile
docker-compose.yml
.env.example           bütün gizli dəyərlərin nümunəsi (.env Git-də YOXDUR)
docs/architecture.md   arxitektura diaqramı, portlar, DNS qeydləri
```

## Əsas imkanlar
- **CRUD:** Tələbələr, Müəllimlər, Kurslar, Qeydiyyatlar, Ödənişlər (əlavə et, bax, dəyiş, sil).
- **FİN kod:** tələbənin 7 simvollu unikal FİN kodu var. Qeydiyyat və ödənişdə tələbə **ID ilə yox, FİN ilə** seçilir; ödənişdə FİN yazılanda tələbənin kursları siyahıda çıxır.
- **Fənlər:** müəllimin fənləri əllə yazılmır, checklist-dən seçilir (`fennler` cədvəli).
- **Müəllim şifrəsi:** hər müəllimin öz şifrəsi var (bazada bcrypt hash). Əlavə etmək və silmək üçün müəllim seçilib şifrəsi daxil edilir.
- **Dil (AZ/EN) və tema (qaranlıq/işıqlı):** bütün bölmələrdə dəyişir, seçim brauzerdə yadda qalır.
- **Hesabatlar:** kurslar üzrə qeydiyyat və ödəniş, ödəniş üsulları, tələbə-kurs siyahısı.

### Müəllim şifrəsi necə işləyir
| Əməliyyat | Tələb |
|---|---|
| Baxmaq | Şifrə lazım deyil |
| Əlavə etmək (tələbə, kurs, qeydiyyat, ödəniş, müəllim) | İstənilən müəllimin şifrəsi |
| Silmək | İstənilən müəllimin şifrəsi |
| Müəllimin məlumatını/şifrəsini dəyişmək | Yalnız həmin müəllimin öz şifrəsi |
| Tələbə, kurs, qeydiyyat, ödəniş məlumatını dəyişmək | Şifrə lazım deyil (istənilsə `requireTeacher`-i `app.put` marşrutlarına əlavə etmək kifayətdir) |

- İlk müəllim (baza boş olanda) şifrəsiz əlavə olunur, şifrəsini özü təyin edir. Sonrakı müəllimləri artıq mövcud müəllim əlavə edir.
- Sonuncu müəllimi silmək olmaz (yoxsa sistem yenidən şifrəsiz açılardı).
- Şifrə sınaqları məhdudlaşdırılıb (10 dəqiqədə 60 uğursuz cəhd).

## Lokal işə salma (test)
```bash
cp .env.example .env          # DB_HOST=db yaz
docker compose --profile local up -d --build
# sayt: http://localhost
```

## Quraşdırma: iki VM
### VM2 - PostgreSQL
```bash
sudo apt update && sudo apt install -y postgresql
sudo -u postgres psql -c "CREATE USER course_app WITH PASSWORD 'GÜCLÜ_ŞİFRƏ';" \
                      -c "CREATE DATABASE coursedb OWNER course_app;"
# sxemi yüklə (repo faylını VM2-yə scp ilə at və ya repo-nu klonla)
PGPASSWORD='GÜCLÜ_ŞİFRƏ' psql -h localhost -U course_app -d coursedb -f db/init.sql

# yalnız daxili IP-də dinlə: /etc/postgresql/16/main/postgresql.conf
#   listen_addresses = 'localhost,<VM2_DAXILI_IP>'
# yalnız VM1 qoşula bilsin: /etc/postgresql/16/main/pg_hba.conf
#   host  coursedb  course_app  <VM1_DAXILI_IP>/32  scram-sha-256
sudo systemctl restart postgresql

sudo ufw allow OpenSSH
sudo ufw allow from <VM1_DAXILI_IP> to any port 5432 proto tcp
sudo ufw enable
```
VM2-nin public IP-si olmamalıdır (və ya provayderin firewall-ında 5432 bağlı olmalıdır).

### VM1 - frontend + backend
```bash
sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
sudo systemctl enable --now docker            # VM restart olanda Docker özü qalxır
git clone <REPO_URL> && cd course-management
cp .env.example .env && nano .env             # DB_HOST = VM2 daxili IP, DB_PASSWORD = yuxarıdakı şifrə
docker compose up -d --build
docker compose ps                             # ikisi də "Up" olmalıdır
```
Konteynerlərdə `restart: unless-stopped` olduğu üçün `sudo reboot`-dan sonra sayt özü qalxır.

Yeniləmə: `git pull && docker compose up -d --build`

### Cloudflare
1. Domeni Cloudflare-ə əlavə et, registrar-da nameserver-ləri Cloudflare-in verdiyi ikisi ilə əvəz et.
2. DNS bölməsində qeydlər (izahı `docs/architecture.md`-də): `A kurs → VM1 public IP` (Proxied) və `CNAME www → kurs.domen.az` (Proxied).
3. SSL/TLS → **Flexible** (Cloudflare ↔ VM1 80-ci port) və **Always Use HTTPS** aç. İstifadəçi tərəfdə sayt HTTPS ilə açılır.
   Daha təhlükəsiz variant: Full (strict) + Cloudflare Origin sertifikatı (nginx-ə 443 əlavə etmək lazımdır).

## Təhlükəsizlik qeydləri
- Şifrə, token, bazanın parolu Git-də yoxdur: yalnız VM1-dəki `.env`-dədir.
- Müəllim şifrələri bcrypt hash kimi saxlanır. Kartın **tam nömrəsi saxlanmır**, yalnız son 4 rəqəm.
- Bütün SQL sorğuları parametrlidir (SQL injection yoxdur).
- **Diqqət:** baxış (GET) açıqdır, yəni linki bilən tələbə siyahısını görə bilər. Tələbələrin şəxsi məlumatı olduğuna görə Cloudflare Zero Trust → Access ilə (pulsuz plan) sayta e-poçt girişi qoymaq məsləhətdir.

## WinForms versiyasından nələr düzəldilib
- Ödənişdə qeydiyyat ID əvəzinə FİN ilə seçilir; tələbə qeydiyyatına FİN əlavə olunub.
- Fənn əllə yazılmır, checklist ilə seçilir.
- Dil dəyişəndə bütün bölmələr, cədvəl başlıqları, düymələr və xəta mesajları dəyişir.
- İşıqlı temada sol menyudakı yazılar itmir (rənglər tema dəyişənlərindən gəlir).
- Hesabat 1-də ödənişlər qeydiyyat sayını şişirdirdi (JOIN təkrarı), alt sorğu ilə düzəldilib; eyni adlı kurslar artıq birləşmir.
- Kartın tam nömrəsi əvəzinə son 4 rəqəm saxlanır.
- ID-ləri əllə yazmaq əvəzinə siyahıdan seçim (müəllim, kurs); validasiya və aydın xəta mesajları (FİN, telefon, email, dublikat, istifadədə olan məlumatı silmə).
- Ölü kod (istifadə olunmayan repository qatı, `Form1`, saxta Logout) çıxarılıb.

## Kim nə edib
| Üzv | Məsuliyyət |
|---|---|
| _Ad Soyad_ | _backend / baza_ |
| _Ad Soyad_ | _frontend_ |
| _Ad Soyad_ | _VM, Docker, Cloudflare, DNS_ |
