
import 'moment/locale/de'
import 'moment/locale/tr'
import { LocalizedText, Text } from "../LocalizedText"
import { getSpecialDays, HijriMonth, toHijri } from "./HijriDate"
import moment from 'moment'
import { Config } from './config'
import { now } from '../now'
import { cachedFetch } from '../cachedFetch'

export class PrayerTime {
  name: LocalizedText = { de: "", tr: "", bs: "" }
  time: string = "00:00"
}

export class PrayerTimesData {
  city: string = ""
  date: LocalizedText = { de: "", tr: "", bs: "" }
  hijri: LocalizedText = { de: "", tr: "", bs: "" }
  specialDay: LocalizedText | undefined = undefined
  times: Array<PrayerTime> = []
  sabah: PrayerTime | undefined = undefined;
  cuma: PrayerTime | undefined = undefined;
  countdown: string = "00:00";
  time: string = "00:00";
  selectionIdx: number = -1;
  highlight: { name: LocalizedText, time: string } | undefined = undefined;
  kerahat: boolean = false;
  isRamadan: boolean = false;
  // Day before the first Ramadan: the first Tarawih takes place in the evening.
  isFirstTarawih: boolean = false;
  hijriMonth: HijriMonth = HijriMonth.MUHARRAM;
  hijriDay: number = 1;
  currentLanguage: number = 0;
}


export async function updatePrayerTimesData(data: PrayerTimesData, config: Config): Promise<PrayerTimesData> {
  let date = now();

  if (data.selectionIdx < 0) data = { ...data, selectionIdx: data.selectionIdx + 6 };

  let time = date.format("HH:mm:ss");

  var selectionIdx = data.times.map(e => e.time + ":00").concat("23:59:59").findIndex((item) => time <= item) - 1

  var next = moment(date.format("YYYY-MM-DD ") + data.times[(selectionIdx + 1) % 6].time, "YYYY-MM-DD HH:mm");
  next = next.startOf("minute");
  if (next < date) {
    next = next.add(1, 'days');
  }

  let diff = next.unix() - date.unix()
  let seconds = diff % 60
  let minutes = Math.floor(diff / 60) % 60
  let hours = Math.floor(diff / 60 / 60)

  let countdown = (hours < 10 ? "0" + hours : hours) + ":" + (minutes < 10 ? "0" + minutes : minutes) + ":" + (seconds < 10 ? "0" + seconds : seconds);

  var prev = selectionIdx < 0 ? date : moment(date.format("YYYY-MM-DD ") + data.times[(selectionIdx) % 6].time, "YYYY-MM-DD HH:mm");

  let passed = (date.unix() - prev.unix()) / 60
  let left = (next.unix() - date.unix()) / 60

  let highlight = undefined;
  if (config.showHighlightAlways) {
    switch (selectionIdx) {
      case 0/*Fajr*/: highlight = { time: data.times[0].time, name: Text.CurrentPrayerTime.FAJR }; break;
      case 1/*    */: highlight = { time: data.times[1].time, name: { de: "", tr: "", bs: "" } }; break;
      case 2/*Dhuhr*/:
        if (date.isoWeekday() !== 5) {
          highlight = { time: data.times[2].time, name: Text.CurrentPrayerTime.DHUHR };
        } else {
          let cuma = data.cuma ? data.cuma.time : data.times[2].time;
          highlight = { time: cuma, name: Text.CurrentPrayerTime.CUMA };
        }
        break;
      case 3/*Asr*/: highlight = { time: data.times[3].time, name: Text.CurrentPrayerTime.ASR }; break;
      case 4/*Maghrib*/: highlight = { time: data.times[4].time, name: Text.CurrentPrayerTime.MAGHRIB }; break;
      case 5/*Ishaa*/: highlight = { time: data.times[5].time, name: Text.CurrentPrayerTime.ISHAA }; break;
    }
  } else {
    if (config.showHighlight) {
      switch (selectionIdx) {
        case 0/*Fajr*/: if (left <= 35) highlight = { time: data.times[0].time, name: Text.CurrentPrayerTime.FAJR }; break;
        case 1/*    */: highlight = undefined; break;
        case 2/*Dhuhr*/:
          if (data.cuma == null && date.isoWeekday() !== 5) {
            if (passed <= 20) highlight = { time: data.times[2].time, name: Text.CurrentPrayerTime.DHUHR };
          } else {
            let cuma = data.cuma ? data.cuma.time : data.times[2].time;
            var dhuhr = moment(date.format("YYYY-MM-DD ") + cuma);
            passed = (date.unix() - dhuhr.unix()) / 60;
            if (passed >= 0 && passed <= 60) {
              highlight = { time: cuma, name: Text.CurrentPrayerTime.CUMA };
            }
          }
          break;
        case 3/*Asr*/: if (passed <= 20) highlight = { time: data.times[3].time, name: Text.CurrentPrayerTime.ASR }; break;
        case 4/*Maghrib*/: if (passed <= 20) highlight = { time: data.times[4].time, name: Text.CurrentPrayerTime.MAGHRIB }; break;
        case 5/*Ishaa*/:
          if (data.isRamadan || data.isFirstTarawih) {
            if (passed <= 70) highlight = { time: data.times[5].time, name: Text.CurrentPrayerTime.TARAWIH };
          } else {
            if (passed <= 25) highlight = { time: data.times[5].time, name: Text.CurrentPrayerTime.ISHAA };
          }
          break;
      }
    }
  }
  data = { ...data, countdown: `${countdown}`, selectionIdx: selectionIdx, time: time, highlight: highlight };

  if (Text.forMoment(date.startOf('day')).de !== data.date.de) {
    return await getPrayerTimesData(config);
  }
  return data;
}


export function determineScreenStatus(data: PrayerTimesData): boolean | undefined {
  // Without prayer times no decision can be made; keep the current screen state.
  if (data.times.length === 0) return undefined;

  // Screen schedule during Ramadan:
  // - on during the day
  // - two hours after Ishaa (Tarawih)
  // - one hour before Fajr
  // - the whole night on Laylat al-Qadr
  // - Eid al-Fitr from sunrise until Dhuhr
  let date = now();
  var hour = 60 * 60;

  // Laylat al-Qadr: keep the screen on for the whole night
  // (evening of the 26th Ramadan until Fajr of the 27th).
  let laylatAlQadrEvening =
    (data.hijriMonth === HijriMonth.RAMADAN && data.hijriDay === 26) ||
    data.specialDay === Text.HijriDays.LAYLATALQADR;
  let laylatAlQadrMorning = data.hijriMonth === HijriMonth.RAMADAN && data.hijriDay === 27;

  switch (data.selectionIdx) {
    case -1/*Before Fajr*/: {
      // Laylat al-Qadr lasts until Fajr.
      if (laylatAlQadrMorning) return true;
      // During Ramadan the screen turns on one hour before Fajr.
      if (!data.isRamadan) return false;
      var fajr = moment(date.format("YYYY-MM-DD ") + data.times[0].time, "YYYY-MM-DD HH:mm");
      return date.unix() >= fajr.clone().subtract(1, "hour").unix();
    }
    case 0/*Fajr*/: return true;
    case 1/*Sunrise - Dhuhr*/: {
      // During Ramadan the screen stays on during the day.
      if (data.isRamadan) return true;
      // Eid al-Fitr: keep the screen on from sunrise until Dhuhr.
      if (data.hijriMonth === HijriMonth.SHAWWAL && data.hijriDay === 1) return true;
      if (data.specialDay === Text.HijriDays.EID_AL_ADHA_DAY1 || data.specialDay === Text.HijriDays.EID_AL_FITR_DAY1) return true
      var prev = moment(date.format("YYYY-MM-DD ") + data.times[1].time, "YYYY-MM-DD HH:mm");
      var next = moment(date.format("YYYY-MM-DD ") + data.times[2].time, "YYYY-MM-DD HH:mm");
      let passed = date.unix() - prev.unix()
      let left = next.unix() - date.unix()
      return left < hour || passed < hour;
    }
    case 2/*Dhuhr*/: return true;
    case 3/*Asr*/: return true;
    case 4/*Maghrib*/: return true;
    case 5/*Ishaa*/: {
      // Laylat al-Qadr lasts until midnight.
      if (laylatAlQadrEvening) return true;
      var prev = moment(date.format("YYYY-MM-DD ") + data.times[5].time, "YYYY-MM-DD HH:mm");
      let passed = date.unix() - prev.unix()
      // During Ramadan (and on the first Tarawih) the screen stays on for
      // two hours after Ishaa for the Tarawih prayer.
      if (data.isRamadan || data.isFirstTarawih) return passed < 2 * hour;
      return passed < hour;
    }
  }

  return true;
}



export function getPrayerTimesData(config: Config): Promise<PrayerTimesData> {
  return cachedFetch(config.city).then(async data => {
    let today = now()
    var date = today.format("YYYY-MM-DD");

    let hijri = await toHijri(today);
    let tomorrow = await toHijri(today.clone().startOf("day").add(1, "days"));
    let specialDay = config.showSpecialDays ? await getSpecialDays(hijri) : null;


    var line = data.split("\n").find(line => line.startsWith(date))

    if (line === undefined) { // fallback ignoring year
      line = data.split("\n").find(line => line.substring(4).startsWith(date.substring(4)))


      var lineTz = new Date(line?.split(";")[0]! + " 10:00").getTimezoneOffset() / 60;
      var todayTz = new Date(date + " 10:00").getTimezoneOffset() / 60;



      if (lineTz !== todayTz) {
        var array = line!!.split(";").slice(1).map(function (t) {
          var [hour, minute] = t.split(":");
          var hourInt = parseInt(hour) + (lineTz - todayTz);
          while (hourInt < 0) hourInt += 24;
          while (hourInt > 23) hourInt -= 24;
          if (hourInt < 10) hour = "0" + hourInt; else hour = "" + hourInt;
          return hour + ":" + minute;
        });


        line = date + ";" + array.join(";");
      }


    }

    var isRamadan = hijri.month === HijriMonth.RAMADAN;
    // The evening of the last day of Sha'ban is the first Tarawih, but still
    // belongs to the previous Hijri day.
    var isFirstTarawih = !isRamadan && tomorrow.month === HijriMonth.RAMADAN && tomorrow.day === 1;

    var [fajr, sun, dhuhr, asr, maghrib, ishaa] = line!!.split(";").slice(1);

    let sabahMinutes = isRamadan && config.sabahRamadan ? config.sabahRamadan : config.sabah;

    var sabah = sabahMinutes ? (sabahMinutes > 0 ?
      moment(fajr, ['h:m a', 'H:m']).add(sabahMinutes, "minutes").format("HH:mm") :
      moment(sun, ['h:m a', 'H:m']).add(sabahMinutes, "minutes").format("HH:mm")
    ) : undefined;

    var cuma: string | undefined = dhuhr.startsWith("13:") ? config.cumaSummer : config.cumaWinter;
    if (cuma && cuma < dhuhr) cuma = undefined;
    if (today.isoWeekday() !== 5) {
      cuma = undefined;
    }

    return updatePrayerTimesData({
      city: config.city,
      date: Text.forMoment(today),
      hijri: Text.forHijriDate(hijri),
      specialDay: specialDay,
      times: [
        { name: Text.PrayerTimes.FAJR, time: fajr },
        { name: Text.PrayerTimes.SUN, time: sun },
        { name: Text.PrayerTimes.DHUHR, time: dhuhr },
        { name: Text.PrayerTimes.ASR, time: asr },
        { name: Text.PrayerTimes.MAGHRIB, time: maghrib },
        { name: Text.PrayerTimes.ISHAA, time: ishaa }
      ],
      sabah: config.sabah ? { name: Text.PrayerTimes.SABAH, time: sabah } : undefined,
      cuma: cuma ? { name: Text.PrayerTimes.CUMA, time: cuma } : undefined,
      isRamadan: isRamadan,
      isFirstTarawih: isFirstTarawih,
      hijriMonth: hijri.month,
      hijriDay: hijri.day
    } as PrayerTimesData, config)

  })

}
