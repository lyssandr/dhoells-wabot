const jadwalData = require("../database/jadwalData.json");

const SHIFT_TIMES = {
  "1": { start: "07.30", end: "08.30", startM: 450, endM: 510 },
  "2": { start: "08.30", end: "09.30", startM: 510, endM: 570 },
  "3": { start: "09.30", end: "10.30", startM: 570, endM: 630 },
  "4": { start: "10.30", end: "11.30", startM: 630, endM: 690 },
  "5": { start: "11.30", end: "12.30", startM: 690, endM: 750 },
  "6": { start: "12.30", end: "13.30", startM: 750, endM: 810 },
  "7": { start: "13.30", end: "14.30", startM: 810, endM: 870 },
  "8": { start: "14.30", end: "15.30", startM: 870, endM: 930 },
  "9": { start: "15.30", end: "16.30", startM: 930, endM: 990 },
  "10": { start: "16.30", end: "17.30", startM: 990, endM: 1050 }
};

function parseMatkulTime(waktu) {
  if (!waktu || waktu === "-") {
    return {
      isFlexible: true,
      timeStr: "Daring / Fleksibel (UGTV)",
      startStr: null,
      endStr: null,
      startM: null,
      endM: null,
      reminder30M: null
    };
  }

  const shifts = String(waktu).split("/").map(s => s.trim()).filter(Boolean);
  const firstShift = shifts[0];
  const lastShift = shifts[shifts.length - 1];

  const firstData = SHIFT_TIMES[firstShift];
  const lastData = SHIFT_TIMES[lastShift];

  if (!firstData || !lastData) {
    return {
      isFlexible: true,
      timeStr: `Shift ${waktu}`,
      startStr: null,
      endStr: null,
      startM: null,
      endM: null,
      reminder30M: null
    };
  }

  return {
    isFlexible: false,
    shifts: waktu,
    timeStr: `Shift ${waktu} (${firstData.start} - ${lastData.end} WIB)`,
    startStr: firstData.start,
    endStr: lastData.end,
    startM: firstData.startM,
    endM: lastData.endM,
    reminder30M: firstData.startM - 30 // 30 menit sebelum mulai
  };
}

function getScheduleAnalysisForDay(className, dayName, currentMinutes) {
  const classList = jadwalData.classes[className] || [];
  const cleanDayName = dayName.toLowerCase().replace("'", "");

  const todayCourses = classList.filter(item => {
    return item.hari.toLowerCase().replace("'", "") === cleanDayName;
  });

  const parsedCourses = todayCourses.map(item => {
    const timing = parseMatkulTime(item.waktu);
    return {
      ...item,
      timing
    };
  });

  parsedCourses.sort((a, b) => {
    const startA = a.timing.startM !== null ? a.timing.startM : 9999;
    const startB = b.timing.startM !== null ? b.timing.startM : 9999;
    return startA - startB;
  });

  let activeCourse = null;
  let nextCourse = null;
  const completedCourses = [];

  for (const c of parsedCourses) {
    if (c.timing.isFlexible) continue;

    if (currentMinutes >= c.timing.startM && currentMinutes < c.timing.endM) {
      activeCourse = c;
    } else if (c.timing.endM <= currentMinutes) {
      completedCourses.push(c);
    } else if (c.timing.startM > currentMinutes) {
      if (!nextCourse || c.timing.startM < nextCourse.timing.startM) {
        nextCourse = c;
      }
    }
  }

  return {
    className,
    dayName,
    allToday: parsedCourses,
    activeCourse,
    nextCourse,
    completedCourses
  };
}

module.exports = {
  SHIFT_TIMES,
  parseMatkulTime,
  getScheduleAnalysisForDay
};
