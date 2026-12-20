# Arxitektura

```mermaid
flowchart LR
    U["İstifadəçi (brauzer)"] -->|"HTTPS :443"| CF["Cloudflare<br/>DNS + proxy + SSL"]
    CF -->|"HTTP :80"| FE

    subgraph VM1["VM1 - Ubuntu (Docker Compose)"]
        FE["frontend konteyneri<br/>nginx :80"] -->|"/api/* → backend:3000<br/>(daxili Docker şəbəkəsi)"| BE["backend konteyneri<br/>Node.js + Express :3000"]
    end

    BE -->|"TCP :5432<br/>yalnız VM1-in IP-si"| PG

    subgraph VM2["VM2 - Ubuntu"]
        PG[("PostgreSQL :5432<br/>coursedb")]
    end

    GIT["GitHub / GitLab repo"] -->|"git clone / git pull"| VM1
```

## Sorğunun yolu
1. İstifadəçi `https://sayt.domen.az` açır. DNS qeydi (Cloudflare) onu Cloudflare-in proxy ünvanına yönləndirir.
2. Cloudflare HTTPS-i qəbul edir və sorğunu VM1-in 80-ci portuna ötürür.
3. VM1-də **frontend** konteyneri (nginx) statik səhifələri (HTML, CSS, JS) özü verir. `/api/...` ilə başlayan sorğuları isə Docker şəbəkəsi vasitəsilə **backend** konteynerinə ötürür.
4. Backend sorğunu yoxlayır (validasiya, müəllim şifrəsi) və VM2-dəki PostgreSQL-ə qoşulub SQL icra edir.
5. Cavab eyni yolla geri qayıdır.

## Portlar və giriş qaydaları
| Yer | Port | Kim qoşula bilər |
|---|---|---|
| VM1 frontend (nginx) | 80 | Cloudflare (internetə açıq) |
| VM1 backend (Node.js) | 3000 | Yalnız frontend konteyneri (host-a açılmır) |
| VM1 SSH | 22 | Admin |
| VM2 PostgreSQL | 5432 | **Yalnız VM1-in IP-si** (ufw + pg_hba.conf) |
| VM2 SSH | 22 | Admin |

## Kod Git-dən necə gəlir
Developer `git push` edir → VM1-də `git pull` → `docker compose up -d --build` → konteynerlər yenidən qurulur. Şifrələr repoda yoxdur: yalnız VM1-dəki `.env` faylındadır (repoda `.env.example` var).

## DNS qeydləri (Cloudflare)
| Tip | Ad | Dəyər | Proxy | Nə üçün |
|---|---|---|---|---|
| A | `kurs` (və ya `@`) | VM1-in public IP-si | Proxied (narıncı bulud) | Domen adını serverin IP-sinə bağlayır; proxy IP-ni gizlədir və HTTPS verir |
| CNAME | `www` | `kurs.domen.az` | Proxied | `www` variantı eyni sayta getsin |

## Verilənlər bazası (PostgreSQL)
```mermaid
erDiagram
    muellimler ||--o{ kurslar : "dərs deyir"
    muellimler ||--o{ muellim_fennleri : ""
    fennler ||--o{ muellim_fennleri : ""
    telebeler ||--o{ qeydiyyatlar : ""
    kurslar ||--o{ qeydiyyatlar : ""
    qeydiyyatlar ||--o{ odenisler : ""
```
