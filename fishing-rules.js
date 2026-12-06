/** =========================
 *  Fishing rules - what you may keep.
 *
 *  Minnesota's statewide inland rules for the 2019-2020 season (the game
 *  starts in September 2019): open seasons, daily limits and size rules.
 *  A fish you can't keep goes back in the water; it still counts in the
 *  catch log.
 *
 *  - Northern pike follow the North-Central zone (most of the lake
 *    country): 10 a day, those from 22 to 26 inches go back, and only two
 *    over 26 inches.
 *  - Walleye: 6 a day, only one over 20 inches.
 *  - Bass (largemouth and smallmouth together): 6, catch-and-release from
 *    the opener until Memorial Day weekend.
 *  - Muskie: 1, at least 54 inches, from the first Saturday in June to
 *    December 1.
 *  - Lake sturgeon: catch-and-release (keeping one takes a tag).
 *  - The ocean isn't Lake Superior: its trout and salmon use the inland
 *    trout limits (lake trout 2, salmon 5).
 *  - Sunfish, crappie, perch, bullhead, cisco and burbot are open all year;
 *    rock bass, carp and suckers have no limit.
 *
 *  Openers move with the calendar: walleye, pike, bass and lake trout open
 *  on the Saturday two weeks before Memorial Day weekend (May 11, 2019);
 *  walleye, pike and bass close on the last Sunday in February.
 *  ========================= */

Game.FishingRules = (function() {
    'use strict';

    // group: which daily limit the species counts toward.
    const LIMITS = {
        sunfish: {limit: 20, name: 'sunfish'},
        crappie: {limit: 10, name: 'crappie'},
        perch: {limit: 20, name: 'yellow perch'},
        bullhead: {limit: 50, name: 'bullheads'},
        walleye: {limit: 6, name: 'walleye'},
        pike: {limit: 10, name: 'northern pike'},
        bass: {limit: 6, name: 'bass'},
        muskie: {limit: 1, name: 'muskie'},
        cisco: {limit: 10, name: 'cisco'},
        burbot: {limit: 10, name: 'burbot'},
        laketrout: {limit: 2, name: 'lake trout'},
        salmon: {limit: 5, name: 'salmon'}
    };
    const GROUP = {
        bluegill: 'sunfish', pumpkinseed: 'sunfish', crappie: 'crappie', perch: 'perch', bullhead: 'bullhead',
        walleye: 'walleye', pike: 'pike', largemouth: 'bass', smallmouth: 'bass', muskie: 'muskie',
        cisco: 'cisco', burbot: 'burbot', laketrout: 'laketrout', coho: 'salmon', chinook: 'salmon'
        // rockbass, carp, sucker: no limit; sturgeon: never kept
    };

    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    // --- The calendar ---

    function weekday(year, month, day) {
        return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    }

    function daysInMonth(year, month) {
        return new Date(Date.UTC(year, month, 0)).getUTCDate();
    }

    /** The Saturday of Memorial Day weekend (the last Monday in May, less two days). */
    function memorialSaturday(year) {
        let monday = 31;
        while (weekday(year, 5, monday) !== 1) monday--;
        return monday - 2;
    }

    /** The walleye, pike, bass and lake trout opener: two weeks before Memorial Day weekend. */
    function opener(year) {
        return {month: 5, day: memorialSaturday(year) - 14};
    }

    function lastSundayOfFebruary(year) {
        let d = daysInMonth(year, 2);
        while (weekday(year, 2, d) !== 0) d--;
        return {month: 2, day: d};
    }

    function firstSaturdayOfJune(year) {
        let d = 1;
        while (weekday(year, 6, d) !== 6) d++;
        return {month: 6, day: d};
    }

    function thirdSaturdayOfJanuary(year) {
        let d = 1;
        while (weekday(year, 1, d) !== 6) d++;
        return {month: 1, day: d + 14};
    }

    const ord = (m, d) => m * 100 + d;
    const label = (x) => MONTHS[x.month - 1] + ' ' + x.day;

    /**
     * Whether `id` may be kept on `date` ({year, month, day}): {open} when
     * it may, else {open: false, why}. Catch-and-release seasons count as
     * closed for keeping.
     */
    function season(id, date) {
        const today = ord(date.month, date.day);
        const open = opener(date.year), close = lastSundayOfFebruary(date.year);
        // Walleye, pike, bass: open from the opener into the next February.
        const mainOpen = today >= ord(open.month, open.day) || today <= ord(close.month, close.day);
        const nextOpener = () => label(today > ord(close.month, close.day) ? open : opener(date.year));
        switch (id) {
            case 'walleye':
            case 'pike':
                return mainOpen ? {open: true} : {open: false, why: 'the season opens ' + nextOpener()};
            case 'largemouth':
            case 'smallmouth': {
                if (!mainOpen) return {open: false, why: 'the season opens ' + nextOpener()};
                const harvest = memorialSaturday(date.year);
                if (date.month === 5 && date.day < harvest) {
                    return {open: false, why: 'bass are catch-and-release until May ' + harvest};
                }
                return {open: true};
            }
            case 'muskie': {
                const from = firstSaturdayOfJune(date.year);
                if (today >= ord(from.month, from.day) && today <= ord(12, 1)) return {open: true};
                const next = today > ord(12, 1) ? firstSaturdayOfJune(date.year + 1) : from;
                return {open: false, why: 'the muskie season opens ' + label(next)};
            }
            case 'laketrout': {
                // Open water from the opener to September 30; on the ice from mid-January to March 31.
                const winter = thirdSaturdayOfJanuary(date.year);
                if (today >= ord(open.month, open.day) && today <= ord(9, 30)) return {open: true};
                if (today >= ord(winter.month, winter.day) && today <= ord(3, 31)) return {open: true};
                const next = today > ord(9, 30) ? thirdSaturdayOfJanuary(date.year + 1)
                    : today < ord(winter.month, winter.day) ? winter : open;
                return {open: false, why: 'the lake trout season opens ' + label(next)};
            }
            case 'sturgeon':
                return {open: false, why: 'lake sturgeon are catch-and-release'};
            default:
                return {open: true};
        }
    }

    // --- Today's catch ---

    /** A fresh count of what's been kept on game day `day`. */
    function freshTally(day) {
        return {day, groups: {}, walleyeOver20: 0, pikeOver26: 0};
    }

    /**
     * May a fish of species `id`, `inches` long, be kept on `date` with
     * `tally` already kept today? {keep: true} or {keep: false, why}.
     */
    function verdict(id, inches, date, tally) {
        const s = season(id, date);
        if (!s.open) return {keep: false, why: s.why};
        if (id === 'muskie' && inches < 54) return {keep: false, why: 'a muskie must be at least 54 inches'};
        if (id === 'pike' && inches >= 22 && inches <= 26) return {keep: false, why: 'northern pike from 22 to 26 inches must go back'};
        if (id === 'pike' && inches > 26 && tally.pikeOver26 >= 2) return {keep: false, why: 'only two northern pike over 26 inches a day'};
        if (id === 'walleye' && inches > 20 && tally.walleyeOver20 >= 1) return {keep: false, why: 'only one walleye over 20 inches a day'};
        const group = GROUP[id];
        if (group && (tally.groups[group] || 0) >= LIMITS[group].limit) {
            return {keep: false, why: "you've kept your limit of " + LIMITS[group].limit + ' ' + LIMITS[group].name + ' today'};
        }
        return {keep: true};
    }

    /** Count a kept fish in `tally`. */
    function count(id, inches, tally) {
        const group = GROUP[id];
        if (group) tally.groups[group] = (tally.groups[group] || 0) + 1;
        if (id === 'walleye' && inches > 20) tally.walleyeOver20++;
        if (id === 'pike' && inches > 26) tally.pikeOver26++;
    }

    /** Today's tally in the game state (a new one each day). */
    function todaysTally() {
        const day = Game.Clock.day();
        if (!Game.state.fishKept || Game.state.fishKept.day !== day) Game.state.fishKept = freshTally(day);
        return Game.state.fishKept;
    }

    /** For the catch log: what's been kept today, e.g. ['sunfish 5/20', 'walleye 1/6']. */
    function todaysLimits() {
        const tally = todaysTally();
        return Object.keys(LIMITS).filter(g => tally.groups[g])
            .map(g => LIMITS[g].name + ' ' + tally.groups[g] + '/' + LIMITS[g].limit);
    }

    // --- For the field guide ---

    const SEASON_TEXT = {
        walleye: 'Season: the opener in mid-May to the last Sunday in February.',
        pike: 'Season: the opener in mid-May to the last Sunday in February.',
        largemouth: 'Season: the opener in mid-May to late February; catch-and-release until Memorial Day weekend.',
        smallmouth: 'Season: the opener in mid-May to late February; catch-and-release until Memorial Day weekend.',
        muskie: 'Season: the first Saturday in June to December 1.',
        laketrout: 'Season: the opener in mid-May to September 30, and mid-January to March 31 on the ice.'
    };
    const SIZE_TEXT = {
        walleye: 'Only one over 20 inches a day.',
        pike: 'Those from 22 to 26 inches go back; only two over 26 inches a day (North-Central zone).',
        muskie: 'Must be at least 54 inches.'
    };

    /** The rules for species `id`, as lines of text, with whether it may be kept on `date`. */
    function describe(id, date) {
        const lines = [];
        if (id === 'sturgeon') return ['Catch-and-release only: keeping one takes a special tag.'];
        lines.push(SEASON_TEXT[id] || 'Season: open all year.');
        const group = GROUP[id];
        if (group) {
            const together = {sunfish: ' (bluegill and pumpkinseed together)', bass: ' (largemouth and smallmouth together)',
                salmon: ' (coho and chinook together)'}[group] || '';
            lines.push('Daily limit: ' + LIMITS[group].limit + ' ' + LIMITS[group].name + together + '.');
        } else {
            lines.push('No limit: a rough fish.');
        }
        if (SIZE_TEXT[id]) lines.push(SIZE_TEXT[id]);
        const s = season(id, date);
        lines.push(s.open ? 'Open today.' : 'Not today: ' + s.why + '.');
        return lines;
    }

    /**
     * The size rules for species `id` on `date`, as zones along the length
     * (inches): {from, to, kind, label}, kind 'keep', 'limited' (only so
     * many a day) or 'release'. Out of season, it's all 'release'.
     */
    function sizeZones(id, date) {
        const s = season(id, date);
        if (!s.open) return [{from: 0, to: Infinity, kind: 'release', label: id === 'sturgeon' ? 'catch-and-release' : 'closed season'}];
        if (id === 'pike') {
            return [{from: 0, to: 22, kind: 'keep'}, {from: 22, to: 26, kind: 'release', label: '22-26 in go back'},
                {from: 26, to: Infinity, kind: 'limited', label: '2 a day over 26 in'}];
        }
        if (id === 'walleye') return [{from: 0, to: 20, kind: 'keep'}, {from: 20, to: Infinity, kind: 'limited', label: '1 a day over 20 in'}];
        if (id === 'muskie') return [{from: 0, to: 54, kind: 'release', label: 'under 54 in go back'}, {from: 54, to: Infinity, kind: 'keep'}];
        return [{from: 0, to: Infinity, kind: 'keep'}];
    }

    return {LIMITS, GROUP, opener, season, freshTally, verdict, count, todaysTally, todaysLimits, describe, sizeZones};
})();
