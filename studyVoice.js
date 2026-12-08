export const STUDY_PERMISSIONS = Object.freeze({
    phone: { label: 'Tra bài bằng điện thoại', minutes: 5 },
    away: { label: 'Ra ngoài', minutes: 3 },
});

export const MAX_PERMISSION_MINUTES = 15;
const MAX_RETURN_SAMPLE_GAP = 2200;
const LEAVE_CONFIRM_MS = 2000;
const RETURN_CONFIRM_MS = 1600;

const MINUTE_WORDS = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
const DURATION = /\b(\d+|(?:mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi|tram)(?: (?:mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi|tram))*)\s*(?:phut|p)\b/;

export function parseStudyRequest(transcript, { handsFree = false, defaultMinutes = {} } = {}) {
    const normalized = transcript.toLowerCase().normalize('NFD')
        .replace(/\p{Diacritic}/gu, '').replaceAll('đ', 'd')
        .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const text = normalized.replace(/^goc hoc(?: oi)?\s+/, '');
    if (handsFree && text === normalized
        && !/^(?:cho (?:con|em|minh|toi)|(?:con|em|minh|toi) (?:xin|muon|can|tra|dung|ra|di|quay|tro|vao|da|tiep)|xin (?:phep|ra|tra)|tra bai|tra cuu|ra ngoai|quay lai|tro lai)\b/.test(text)) return null;
    if (/\b(khong|chua)\b/.test(text)) return null;
    if (/^(?:(?:con|em|minh|toi) )?(?:da )?(?:tro lai|quay lai|vao lai|vao roi|tiep tuc hoc|tra bai xong|xin phep xong|dung lai|huy xin phep)(?: roi)?(?: a| day)?$/.test(text)) return { type: 'end' };
    const phone = /\b(tra bai|tra cuu|tra tu|dung dien thoai|dung dt|xem dien thoai)\b/.test(text);
    const away = /\b(xin ra|ra ngoai|roi ban|roi cho|di ve sinh|di lay nuoc|di uong nuoc)\b/.test(text);
    if (phone === away) return null;
    const type = phone ? 'phone' : 'away';
    const stated = text.match(DURATION)?.[1];
    let minutes = defaultMinutes[type] ?? STUDY_PERMISSIONS[type].minutes;
    if (/\b(giay|gio)\b/.test(text) || (!stated && /\bphut\b/.test(text))) minutes = NaN;
    else if (stated) {
        const suffix = stated.match(/^muoi (\S+)$/)?.[1];
        minutes = suffix ? 10 + MINUTE_WORDS[suffix] : MINUTE_WORDS[stated] ?? Number(stated);
    }
    return { type, minutes };
}

export class StudyReturn {
    constructor() {
        this.expectedPresence = false;
        this.streakSince = null;
        this.lastSample = null;
    }

    update(person, now) {
        if (this.lastSample !== null && now - this.lastSample > MAX_RETURN_SAMPLE_GAP) this.streakSince = null;
        this.lastSample = now;
        if (person !== this.expectedPresence) {
            this.streakSince = null;
            return '';
        }
        this.streakSince ??= now;
        const requiredMs = this.expectedPresence ? RETURN_CONFIRM_MS : LEAVE_CONFIRM_MS;
        if (now - this.streakSince < requiredMs) return '';
        if (this.expectedPresence) return 'returned';
        this.expectedPresence = true;
        this.streakSince = null;
        return 'left';
    }
}
