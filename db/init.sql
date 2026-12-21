
-- ============================================
-- COURSE MANAGEMENT DATABASE
-- PostgreSQL / Render
-- ============================================

-- 1. FENNLER
CREATE TABLE IF NOT EXISTS fennler (
    fenn_id SERIAL PRIMARY KEY,
    ad VARCHAR(100) NOT NULL UNIQUE,
    ad_en VARCHAR(100) NOT NULL
);

-- 2. MUELLIMLER
CREATE TABLE IF NOT EXISTS muellimler (
    muellim_id SERIAL PRIMARY KEY,
    tam_ad VARCHAR(100) NOT NULL,
    telefon VARCHAR(20) NOT NULL,
    email VARCHAR(100),
    sifre_hash TEXT NOT NULL
);

-- 3. TELEBELER
CREATE TABLE IF NOT EXISTS telebeler (
    telebe_id SERIAL PRIMARY KEY,
    ad VARCHAR(50) NOT NULL,
    soyad VARCHAR(50) NOT NULL,
    fin CHAR(7) NOT NULL UNIQUE
        CHECK (fin ~ '^[A-Z0-9]{7}$'),
    telefon VARCHAR(20) NOT NULL,
    email VARCHAR(100),
    qeydiyyat_tarixi TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 4. MUELLIM_FENNLERI
CREATE TABLE IF NOT EXISTS muellim_fennleri (
    muellim_id INT NOT NULL
        REFERENCES muellimler(muellim_id) ON DELETE CASCADE,
    fenn_id INT NOT NULL
        REFERENCES fennler(fenn_id) ON DELETE RESTRICT,
    PRIMARY KEY (muellim_id, fenn_id)
);

-- 5. KURSLAR
CREATE TABLE IF NOT EXISTS kurslar (
    kurs_id SERIAL PRIMARY KEY,
    kurs_adi VARCHAR(100) NOT NULL,
    tesvir VARCHAR(500),
    qiymet NUMERIC(10,2) NOT NULL CHECK (qiymet >= 0),
    muddet_ay INT NOT NULL CHECK (muddet_ay > 0),
    muellim_id INT NOT NULL
        REFERENCES muellimler(muellim_id) ON DELETE RESTRICT
);

-- 6. QEYDIYYATLAR
CREATE TABLE IF NOT EXISTS qeydiyyatlar (
    qeydiyyat_id SERIAL PRIMARY KEY,
    telebe_id INT NOT NULL
        REFERENCES telebeler(telebe_id) ON DELETE RESTRICT,
    kurs_id INT NOT NULL
        REFERENCES kurslar(kurs_id) ON DELETE RESTRICT,
    qeydiyyat_tarixi TIMESTAMP NOT NULL DEFAULT NOW(),
    status VARCHAR(30) NOT NULL DEFAULT 'Aktiv'
        CHECK (status IN ('Aktiv', 'Tamamlandı', 'Ləğv edildi')),
    UNIQUE (telebe_id, kurs_id)
);

-- 7. ODENISLER
CREATE TABLE IF NOT EXISTS odenisler (
    odenis_id SERIAL PRIMARY KEY,
    qeydiyyat_id INT NOT NULL
        REFERENCES qeydiyyatlar(qeydiyyat_id) ON DELETE RESTRICT,
    mebleg NUMERIC(10,2) NOT NULL CHECK (mebleg > 0),
    odenis_tarixi TIMESTAMP NOT NULL DEFAULT NOW(),
    odenis_usulu VARCHAR(50) NOT NULL
        CHECK (odenis_usulu IN ('Kart', 'Nağd', 'Bank Transfer')),
    kart_son4 CHAR(4)
        CHECK (kart_son4 ~ '^[0-9]{4}$')
);

-- 8. INDEXLER
CREATE INDEX IF NOT EXISTS ix_qeyd_kurs
ON qeydiyyatlar(kurs_id);

CREATE INDEX IF NOT EXISTS ix_odenis_qey
ON odenisler(qeydiyyat_id);

-- 9. ILKIN FENN MELUMATLARI
INSERT INTO fennler (ad, ad_en) VALUES
('Riyaziyyat', 'Mathematics'),
('Fizika', 'Physics'),
('Kimya', 'Chemistry'),
('Biologiya', 'Biology'),
('İngilis dili', 'English'),
('Rus dili', 'Russian'),
('Azərbaycan dili', 'Azerbaijani'),
('Tarix', 'History'),
('Coğrafiya', 'Geography'),
('İnformatika', 'Computer science'),
('Proqramlaşdırma', 'Programming'),
('Dizayn', 'Design')
ON CONFLICT (ad) DO NOTHING;

-- 10. YOXLAMA
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
AND table_type = 'BASE TABLE'
ORDER BY table_name;
