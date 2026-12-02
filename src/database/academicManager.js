/**
 * Academic Manager untuk Claryn AI
 * Mengelola materi perkuliahan, kisi-kisi UTS/UAS, kelompok, tugas, dan kunci jawaban.
 */

const fs = require("fs");
const path = require("path");

const ACADEMIC_DIR = path.resolve(__dirname, "./academic");
const TUGAS_FILE = path.join(ACADEMIC_DIR, "tugasData.json");
const KELOMPOK_FILE = path.join(ACADEMIC_DIR, "kelompokData.json");
const RAW_MATKUL_DIR = path.resolve(__dirname, "../../MATKUL 2IA13");

/**
 * Ambil semua daftar tugas
 */
function getAllAssignments() {
  if (!fs.existsSync(TUGAS_FILE)) return [];
  try {
    const raw = fs.readFileSync(TUGAS_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (e) {
    console.error("[ACADEMIC] Error read tugasData.json:", e);
    return [];
  }
}

/**
 * Cari tugas berdasarkan mata kuliah atau kata kunci
 */
function searchAssignments(keyword = "") {
  const all = getAllAssignments();
  if (!keyword) return all;
  const kw = keyword.toLowerCase();
  return all.filter(t =>
    t.matkul.toLowerCase().includes(kw) ||
    t.judul.toLowerCase().includes(kw) ||
    t.topik.toLowerCase().includes(kw)
  );
}

/**
 * Ambil semua data kelompok atau cari kelompok mahasiswa/matkul tertentu
 */
function getKelompokData({ matkul = "", studentName = "", groupNumber = null } = {}) {
  if (!fs.existsSync(KELOMPOK_FILE)) return null;
  try {
    const raw = fs.readFileSync(KELOMPOK_FILE, "utf-8");
    const data = JSON.parse(raw);
    let courses = data.courses || [];

    // Filter berdasarkan mata kuliah jika ada
    if (matkul && matkul.trim().length > 0) {
      const kw = matkul.toLowerCase().trim();
      courses = courses.filter(c =>
        c.courseName.toLowerCase().includes(kw) ||
        c.courseId.toLowerCase().includes(kw) ||
        (c.alias && c.alias.some(a => a.toLowerCase().includes(kw)))
      );
    }

    // Jika mencari nama mahasiswa spesifik (contoh: "Musa")
    if (studentName && studentName.trim().length > 0) {
      const nameKw = studentName.toLowerCase().trim();
      const matchedResults = [];

      for (const c of courses) {
        for (const g of c.groups) {
          const isMember = g.members.some(m => m.toLowerCase().includes(nameKw));
          if (isMember) {
            matchedResults.push({
              courseName: c.courseName,
              groupNumber: g.groupNumber,
              isOwnerGroup: g.isOwnerGroup || false,
              members: g.members,
              matchedStudent: studentName
            });
          }
        }
      }
      return {
        query: { studentName, matkul },
        foundInGroups: matchedResults
      };
    }

    // Jika mencari nomor kelompok spesifik (contoh: Kelompok 6)
    if (groupNumber !== null && groupNumber !== undefined) {
      const gNum = parseInt(groupNumber);
      const filteredCourses = courses.map(c => ({
        ...c,
        groups: c.groups.filter(g => g.groupNumber === gNum)
      })).filter(c => c.groups.length > 0);

      return {
        query: { groupNumber: gNum, matkul },
        courses: filteredCourses
      };
    }

    return {
      class: data.class,
      semester: data.semester,
      university: data.university,
      courses
    };
  } catch (e) {
    console.error("[ACADEMIC] Error read kelompokData.json:", e);
    return null;
  }
}

/**
 * Ambil isi rangkuman materi perkuliahan
 */
function getCourseMaterial(courseFolder = "matematika_informatika", fileName = "01_operasi_biner.md") {
  const targetPath = path.join(ACADEMIC_DIR, courseFolder, fileName);
  if (!fs.existsSync(targetPath)) {
    return null;
  }
  return fs.readFileSync(targetPath, "utf-8");
}

/**
 * Ambil kunci jawaban dan pembahasan lengkap tugas
 */
function getAssignmentSolution(fileName = "kunci_tugas_operasi_biner.md", courseFolder = "matematika_informatika") {
  const targetPath = path.join(ACADEMIC_DIR, courseFolder, fileName);
  if (!fs.existsSync(targetPath)) {
    return null;
  }
  return fs.readFileSync(targetPath, "utf-8");
}

/**
 * Pindai seluruh file mentah di folder C:\BOTWATSAP\MATKUL 2IA13
 */
function scanMatkulRawFiles() {
  if (!fs.existsSync(RAW_MATKUL_DIR)) return [];

  function readDirRecursive(dir) {
    let results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        results = results.concat(readDirRecursive(fullPath));
      } else {
        const relPath = path.relative(RAW_MATKUL_DIR, fullPath);
        const ext = path.extname(ent.name).toLowerCase();
        results.push({
          fileName: ent.name,
          relativePath: relPath,
          fullPath,
          extension: ext,
          category: relPath.split(path.sep)[0] || "UMUM"
        });
      }
    }
    return results;
  }

  try {
    return readDirRecursive(RAW_MATKUL_DIR);
  } catch (e) {
    console.error("[ACADEMIC] Error scan raw files:", e);
    return [];
  }
}

/**
 * Baca isi file mentah tertentu dari MATKUL 2IA13 (hanya untuk teks/dokumen)
 */
function readMatkulRawFile(relativePath) {
  if (!fs.existsSync(RAW_MATKUL_DIR)) return null;
  const targetPath = path.resolve(RAW_MATKUL_DIR, relativePath);

  if (!targetPath.startsWith(RAW_MATKUL_DIR) || !fs.existsSync(targetPath)) {
    return null;
  }

  try {
    const ext = path.extname(targetPath).toLowerCase();
    if (ext === ".txt" || ext === ".md" || ext === ".json") {
      return fs.readFileSync(targetPath, "utf-8");
    }
    return `[File biner / media (${ext}) tersimpan di ${targetPath}]`;
  } catch (e) {
    console.error("[ACADEMIC] Error read raw file:", e);
    return null;
  }
}

module.exports = {
  getAllAssignments,
  searchAssignments,
  getKelompokData,
  getCourseMaterial,
  getAssignmentSolution,
  scanMatkulRawFiles,
  readMatkulRawFile
};
