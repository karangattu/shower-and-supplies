const { test, expect } = require('@playwright/test');

const leaderboardRequest = url => url.origin === 'https://ovwktjjeoowlktdfbuuu.supabase.co' &&
    url.pathname === '/rest/v1/showers%20and%20supplies';

test.beforeEach(async ({ page }) => {
    await page.route('https://**/*', route => route.abort());
    await page.clock.install();
});

async function openGame(page, random = 0.45) {
    await page.addInitScript(value => { Math.random = () => value; }, random);
    await page.goto('/');
}

async function startGame(page) {
    await page.getByRole('button', { name: 'Begin Your Day' }).click();
    await page.clock.runFor(1100);
}

async function expectNoHorizontalOverflow(page) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
}

test('plays a shower, cleans the stall, and fills a request on a laptop', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await openGame(page);
    await expect(page.getByRole('heading', { name: 'Shower & Supplies' })).toBeVisible();
    await expect(page.locator('.instruction-card')).toHaveCount(4);
    await expect(page.getByRole('img', { name: 'Hope’s Corner', exact: true })).toBeVisible();
    await startGame(page);
    await expect(page.getByRole('navigation', { name: 'Game stations' })).toBeHidden();
    for (const id of ['guest-station', 'services-panel', 'supply-station']) {
        await expect(page.locator('#' + id)).toBeVisible();
    }

    const shower = page.locator('#shower-0');
    const guest = page.locator('#guest-1');
    await expect(shower.locator('.sprite')).toHaveCount(0);
    await guest.getByRole('button', { name: 'Start shower' }).press('Enter');
    await expect(shower).toContainText('Showering');
    const sprite = shower.locator('.sprite--shower');
    await expect(sprite).toHaveCSS('animation-name', 'service-frames');
    const frames = await sprite.evaluate(element => {
        const animation = element.getAnimations()[0];
        const duration = animation.effect.getTiming().duration;
        animation.pause();
        const positions = [0, 1, 2, 3].map(index => {
            animation.currentTime = duration * (index + 0.5) / 4;
            return getComputedStyle(element).backgroundPositionX;
        });
        animation.play();
        return positions;
    });
    expect(new Set(frames).size).toBe(4);
    expect((await page.request.get('/assets/service-sprites.webp')).ok()).toBe(true);
    await page.clock.runFor(10_100);
    await expect(shower).toContainText('Clean now');
    await expect(page.locator('#score')).toHaveText('50');
    await shower.click();
    await expect(shower.locator('.sprite--cleaning')).toBeVisible();
    await guest.getByRole('button', { name: 'Give Toothbrush' }).click();
    await expect(page.locator('#served')).toHaveText('1');
    await expect(page.locator('#score')).toHaveText('75');
    await page.clock.runFor(6100);
    await expect(shower).toContainText('Available');

    const images = page.locator('img:visible');
    await expect.poll(() => images.evaluateAll(elements => elements.every(img => img.complete && img.naturalWidth > 0))).toBe(true);
    const gameText = await page.locator('body').innerText();
    expect(gameText).not.toMatch(/\p{Extended_Pictographic}/u);
    await expectNoHorizontalOverflow(page);
});

test('serves a supplies-only guest and a guest with a specific request', async ({ page }) => {
    await openGame(page);
    await startGame(page);
    await page.clock.runFor(5200);

    const rosa = page.locator('#guest-2');
    await expect(rosa).toContainText('Rosa');
    await rosa.getByRole('button', { name: 'Start shower' }).click();
    await page.clock.runFor(5200);

    const dante = page.locator('#guest-3');
    await expect(dante).toContainText('Dante');
    await expect(dante).toContainText('Needs supplies');
    await expect(dante.locator('.guest-action')).toHaveCount(0);
    await dante.getByRole('button', { name: 'Give Razor' }).click();
    await expect(dante).toHaveCount(0);
    await expect(page.locator('#razor-stock')).toHaveText('0');

    await page.clock.runFor(5700);
    await rosa.getByRole('button', { name: 'Give Jacket' }).click();
    await expect(rosa).toHaveCount(0);
    await expect(page.locator('#served')).toHaveText('2');
    await expect(page.locator('#score')).toHaveText('130');
});

test('supports guest and donation drag and drop', async ({ page }) => {
    await openGame(page);
    await startGame(page);
    await page.locator('#guest-1 .guest').dragTo(page.locator('#shower-1'));
    await expect(page.locator('#shower-1')).toContainText('Showering');

    await page.getByRole('button', { name: 'Accept Donations' }).click();
    await page.locator('#supply-1').dragTo(page.locator('.supply-bin[data-type="toothbrush"]'));
    await expect(page.locator('#toothbrush-stock')).toHaveText('3');
    await expect(page.locator('#score')).toHaveText('15');
});

test('pauses cycle and patience timers while help or scores are open', async ({ page }) => {
    await page.route(leaderboardRequest, route => {
        const request = route.request();
        const query = new URL(request.url()).searchParams;
        expect(request.method()).toBe('GET');
        expect(request.headers().apikey).toMatch(/^sb_publishable_/);
        expect(query.get('select')).toBe('player_name,score');
        expect(query.get('order')).toBe('score.desc,created_at.asc,id.asc');
        expect(query.get('limit')).toBe('1000');
        expect(query.get('offset')).toBe('0');
        return route.fulfill({ json: [{ player_name: 'Alex', score: 350 }] });
    });
    await openGame(page, 0.15);
    await startGame(page);

    const guest = page.locator('#guest-1');
    await guest.getByRole('button', { name: 'Start wash' }).click();
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.locator('#washer .sprite--washer')).toHaveCSS('animation-play-state', 'paused');
    await page.clock.runFor(20_000);
    await expect(page.locator('#washer')).toContainText('Washing');
    await page.getByRole('button', { name: 'Resume shift' }).click();

    await page.clock.runFor(12_100);
    await expect(guest).toContainText('Ready to dry');
    await guest.getByRole('button', { name: 'Move to dryer' }).click();
    await expect(page.locator('#dryer .sprite--dryer')).toBeVisible();
    await page.getByRole('button', { name: 'Leaderboard' }).click();
    await expect(page.getByRole('cell', { name: 'Alex' })).toBeVisible();
    await page.clock.runFor(12_000);
    await expect(page.locator('#dryer')).toContainText('Drying');
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    await page.clock.runFor(8100);
    await guest.getByRole('button', { name: 'Give Pants' }).click();
    await expect(page.locator('#score')).toHaveText('100');
    await page.getByRole('button', { name: 'Accept Donations' }).click();
    await page.getByRole('button', { name: 'Call volunteers' }).click();
    await expect(page.locator('#volunteer-sprite')).toBeVisible();
    await expect(page.locator('.supply-item')).toHaveCount(0);
    await expect(page.locator('#pants-stock')).toHaveText('5');
    await page.clock.runFor(1100);
    await expect(page.locator('#washer')).toContainText('Available');
    await expect(page.locator('#dryer')).toContainText('Available');
    await expect(page.locator('#score')).toHaveText('50');
});

test('shows only each player\'s highest score on the leaderboard so others can appear', async ({ page }) => {
    await page.route(leaderboardRequest, route => {
        const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
        const json = offset === 0
            ? [
                { player_name: 'Alex', score: 900 },
                { player_name: 'Alex', score: 850 },
                { player_name: 'alex', score: 800 },
                { player_name: 'Sam', score: 600 },
                { player_name: 'Sam', score: 500 },
                { player_name: 'Jo', score: 400 },
                { player_name: 'Mina', score: 300 },
                { player_name: 'Leo', score: 200 },
                { player_name: 'Kai', score: 100 }
            ]
            : [];
        return route.fulfill({ json });
    });
    await openGame(page);
    await page.getByRole('button', { name: 'Leaderboard' }).click();

    const rows = page.locator('#leaderboard-table-container tbody tr');
    await expect(rows).toHaveCount(5);
    expect(await rows.locator('td').allTextContents()).toEqual([
        'Alex', '900', 'Sam', '600', 'Jo', '400', 'Mina', '300', 'Leo', '200'
    ]);
});

test('keeps looking past full pages of repeat names for other players', async ({ page }) => {
    await page.route(leaderboardRequest, route => {
        const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
        const json = offset === 0
            ? Array.from({ length: 1000 }, (_, index) => ({ player_name: 'Karan', score: 2000 - index }))
            : [{ player_name: 'Sam', score: 50 }, { player_name: 'Sam', score: 40 }, { player_name: 'Jo', score: 30 }];
        return route.fulfill({ json });
    });
    await openGame(page);
    await page.getByRole('button', { name: 'Leaderboard' }).click();

    await expect(page.locator('#leaderboard-table-container tbody tr')).toHaveCount(3);
    expect(await page.locator('#leaderboard-table-container td').allTextContents()).toEqual([
        'Karan', '2000', 'Sam', '50', 'Jo', '30'
    ]);
});

test('retries a voluntary score submission without duplicating it and starts a fresh shift', async ({ page }) => {
    const submissions = [];
    await page.route(leaderboardRequest, route => {
        const request = route.request();
        expect(request.method()).toBe('POST');
        expect(request.headers().apikey).toMatch(/^sb_publishable_/);
        expect(request.headers().prefer).toContain('resolution=ignore-duplicates');
        expect(new URL(request.url()).searchParams.get('on_conflict')).toBe('id');
        submissions.push(request.postDataJSON());
        return route.fulfill({ status: submissions.length === 1 ? 503 : 201, body: '' });
    });
    await openGame(page);
    await startGame(page);
    await page.getByRole('button', { name: 'Accept Donations' }).click();
    await page.locator('#supply-1').click();
    await page.getByRole('button', { name: 'Toothbrush bin' }).click();

    await page.clock.runFor(65_000);
    const summary = page.getByRole('dialog', { name: 'Shift complete' });
    await expect(summary).toBeVisible();
    await expect(summary.locator('#final-score')).toHaveText('15');
    expect(submissions).toHaveLength(0);
    await summary.getByRole('textbox', { name: 'Name for the leaderboard' }).fill('Alex');
    const save = summary.getByRole('button', { name: 'Save score' });
    await save.click();
    await expect(summary.getByRole('status')).toHaveText('Couldn’t save your score. Try again.');
    await save.click();
    await expect(summary.getByRole('status')).toHaveText('Score saved to the leaderboard.');
    expect(submissions).toHaveLength(2);
    expect(submissions[0]).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), player_name: 'Alex', score: 15 });
    expect(submissions[1]).toEqual(submissions[0]);

    await summary.getByRole('button', { name: 'Play Again' }).click();
    await expect(summary).toBeHidden();
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#toothbrush-stock')).toHaveText('2');
});

test.describe('Touch gameplay', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('uses the portrait board with taps for guests and supplies', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openGame(page);
        await expectNoHorizontalOverflow(page);
        await page.getByRole('button', { name: 'Begin Your Day' }).tap();
        await page.clock.runFor(1100);

        const navigation = page.getByRole('navigation', { name: 'Game stations' });
        const guestsTab = navigation.getByRole('button', { name: /^Guests/ });
        const servicesTab = navigation.getByRole('button', { name: /^Services/ });
        const suppliesTab = navigation.getByRole('button', { name: /^Supplies/ });
        await expect(guestsTab).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#services-panel')).toBeHidden();
        await expect(page.locator('#supply-station')).toBeHidden();
        expect(await navigation.evaluate(nav => Math.abs(nav.getBoundingClientRect().bottom - window.innerHeight))).toBeLessThanOrEqual(1);

        await page.locator('#guest-1 .guest').tap();
        await expect(servicesTab).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#guest-station')).toBeHidden();
        await expect(page.locator('#shower-1')).toHaveClass(/tap-target/);
        await page.locator('#shower-1').tap();
        await expect(page.locator('#shower-1')).toContainText('Showering');
        await expect(page.locator('#shower-1 .sprite--shower')).toHaveCSS('animation-name', 'none');

        await suppliesTab.tap();
        await page.getByRole('button', { name: 'Accept Donations' }).tap();
        await page.locator('#supply-1').tap();
        await guestsTab.tap();
        await expect(page.locator('#supply-station')).toBeHidden();
        await suppliesTab.tap();
        await expect(page.locator('#supply-1')).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: 'Toothbrush bin' }).tap();
        await expect(page.locator('#toothbrush-stock')).toHaveText('3');
        await expect(page.locator('#supply-1')).toHaveCount(0);
        await expectNoHorizontalOverflow(page);
    });

    test('keeps the selected panel and shift progress when the phone rotates', async ({ page }) => {
        await openGame(page);
        await startGame(page);
        const navigation = page.getByRole('navigation', { name: 'Game stations' });
        await navigation.getByRole('button', { name: /^Supplies/ }).tap();
        await page.getByRole('button', { name: 'Accept Donations' }).tap();

        await page.setViewportSize({ width: 844, height: 390 });
        await expect(page.locator('#supply-1')).toBeVisible();
        await expect(navigation).toBeHidden();
        for (const id of ['guest-1', 'shower-0', 'washer', 'volunteer-callout-btn', 'supply-bins']) {
            await expect(page.locator('#' + id)).toBeInViewport({ ratio: 1 });
        }
        await page.getByRole('button', { name: 'Pause' }).tap();
        await expect(page.getByRole('dialog', { name: 'Shift paused' })).toBeVisible();
        await page.getByRole('button', { name: 'Resume shift' }).tap();
        await page.locator('#guest-1 .guest').tap();
        await page.locator('#shower-0').tap();
        await expect(page.locator('#shower-0')).toContainText('Showering');

        await page.setViewportSize({ width: 390, height: 844 });
        await expect(navigation).toBeVisible();
        await expect(page.locator('#shower-0')).toContainText('Showering');
        await expectNoHorizontalOverflow(page);
    });

    for (const [width, height] of [[320, 568], [390, 664], [430, 932], [568, 320], [667, 375], [724, 231], [750, 331], [932, 430]]) {
        test(`fits the shift on a ${width}x${height} phone without page scrolling`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await openGame(page);
            await expect(page.getByRole('button', { name: 'Begin Your Day' })).toBeInViewport({ ratio: 1 });
            await startGame(page);
            const overflow = await page.evaluate(() => {
                const { scrollWidth, scrollHeight } = document.documentElement;
                return [scrollWidth - innerWidth, scrollHeight - innerHeight];
            });
            expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
            await expect(page.getByRole('button', { name: 'Pause' })).toBeInViewport({ ratio: 1 });
            await expect(page.locator('#guest-1')).toBeInViewport({ ratio: 1 });
            if (height > width) {
                await page.getByRole('button', { name: /^Services/ }).tap();
                await expect(page.locator('#volunteer-callout-btn')).toBeInViewport({ ratio: 1 });
                await page.getByRole('button', { name: /^Supplies/ }).tap();
            } else {
                await expect(page.locator('#volunteer-callout-btn')).toBeInViewport({ ratio: 1 });
            }
            await page.getByRole('button', { name: 'Accept Donations' }).tap();
            await expect(page.locator('.supply-bin').last()).toBeInViewport({ ratio: 1 });
            await page.getByRole('button', { name: 'Pause' }).tap();
            await expect(page.getByRole('button', { name: 'Resume shift' })).toBeInViewport({ ratio: 1 });
        });
    }
});

test.describe('Rules and difficulty', () => {
    test.beforeEach(async ({ page }) => {
        await openGame(page);
        await startGame(page);
    });

    test('keeps getting harder at every level', async ({ page }) => {
        const levels = await page.evaluate(() => Array.from({ length: 40 }, (_, level) => {
            game.served = level * 7;
            const guest = {};
            resetWait(guest);
            return { wait: guest.waitMax, arrival: ramp(0.3) };
        }));
        for (let level = 1; level < levels.length; level++) {
            expect(levels[level].wait).toBeLessThan(levels[level - 1].wait);
            expect(levels[level].arrival).toBeLessThan(levels[level - 1].arrival);
        }
    });

    test('starts a new day with a different update', async ({ page }) => {
        const first = await page.locator('#daily-event-text').textContent();
        await page.evaluate(() => { game.time = game.dayEndsAt; });
        await page.clock.runFor(200);
        await expect(page.locator('#day-label')).toHaveText('Day 2 update');
        await expect(page.locator('#daily-event-text')).not.toHaveText(first);
    });

    test('never asks for an item that a delayed delivery makes impossible', async ({ page }) => {
        const result = await page.evaluate(() => {
            const shortage = DAILY_EVENTS.find(event => event.shortage);
            const teresa = GUEST_PROFILES.find(profile => profile.name === 'Teresa');
            game.event = shortage;
            const asks = [];
            for (let index = 0; index < 3; index++) {
                const guest = { id: `test-${index}`, profile: teresa };
                requestSupplies(guest);
                game.guests.set(guest.id, guest);
                asks.push(guest.requests.has('sleepingBags'));
            }
            // An unmet request must also keep a shortage from starting.
            game.event = DAILY_EVENTS[0];
            game.inventory.sleepingBags = 0;
            Math.random = () => DAILY_EVENTS.indexOf(shortage) / (DAILY_EVENTS.length - 1) - 0.01;
            startDay(2);
            return { asks, shortageStarted: game.event === shortage };
        });
        expect(result).toEqual({ asks: [true, false, false], shortageStarted: false });
    });

    test('stops donations when shelves are full and sends needed items first', async ({ page }) => {
        const first = await page.evaluate(() => {
            for (const type in game.inventory) game.inventory[type] = 5;
            game.inventory.razor = 0;
            game.guests.set('needs-razor', { id: 'needs-razor', state: 'in-service', requests: new Set(['razor']) });
            acceptDonations();
            return game.supplies.values().next().value;
        });
        expect(first).toBe('razor');
        await page.evaluate(() => {
            game.guests.delete('needs-razor');
            game.inventory.razor = 5;
            updateStats();
        });
        await expect(page.getByRole('button', { name: 'Shelves are full' })).toBeDisabled();
    });

    test('charges more for each volunteer call', async ({ page }) => {
        await page.evaluate(() => { game.score = 130; callVolunteers(); });
        await expect(page.locator('#score')).toHaveText('80');
        await expect(page.locator('#volunteer-hint')).toHaveText('Costs 75 points');
        await page.clock.runFor(8200);
        await page.getByRole('button', { name: 'Call volunteers' }).click();
        await expect(page.locator('#score')).toHaveText('5');
    });

    test('pauses when the player switches apps', async ({ page }) => {
        await page.evaluate(() => {
            Object.defineProperty(document, 'hidden', { value: true, configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await expect(page.getByRole('dialog', { name: 'Shift paused' })).toBeVisible();
    });
});


async function trackSounds(page) {
    await page.addInitScript(() => {
        window.__soundsPlayed = [];
        HTMLMediaElement.prototype.play = function () {
            window.__soundsPlayed.push(this.getAttribute('src'));
            return Promise.resolve();
        };
    });
}

async function playedSounds(page) {
    return page.evaluate(() => window.__soundsPlayed.map(src => src.split('/').pop().replace('.mp3', '')));
}

test.describe('Sound feedback', () => {
    test('serves every sound clip locally as MP3 without calling external CDNs', async ({ page }) => {
        const externalAudio = [];
        page.on('request', request => {
            if (/\.mp3|cdn\.freesound/i.test(request.url()) && !request.url().startsWith('http://127.0.0.1:')) {
                externalAudio.push(request.url());
            }
        });
        await openGame(page);
        await startGame(page);
        await page.clock.runFor(2000);
        expect(externalAudio).toEqual([]);

        const names = ['shower', 'washer', 'dryer', 'spray', 'clean-done', 'cycle-done', 'arrive', 'unhappy',
            'guest-left', 'game-over', 'item-given', 'guest-served', 'donations', 'sort-ok', 'error', 'volunteers', 'new-day', 'chime'];
        for (const name of names) {
            const response = await page.request.get('/assets/sounds/' + name + '.mp3');
            expect(response.ok()).toBe(true);
            expect(response.headers()['content-type']).toContain('audio/mpeg');
        }
    });

    test('plays distinct sounds for shower, spray cleaning, washer, and dryer', async ({ page }) => {
        await trackSounds(page);
        await page.setViewportSize({ width: 1366, height: 900 });
        await openGame(page);
        await startGame(page);

        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.locator('#guest-1 .guest-action').click();
        expect(await playedSounds(page)).toContain('shower');
        expect(await playedSounds(page)).not.toContain('washer');
        expect(await playedSounds(page)).not.toContain('dryer');

        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.clock.runFor(10_200);
        expect(await playedSounds(page)).toContain('cycle-done');

        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.locator('#shower-0').click();
        expect(await playedSounds(page)).toContain('spray');
        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.clock.runFor(6500);
        expect(await playedSounds(page)).toContain('clean-done');

        // A guest needing a wash, then a dryer.
        await page.evaluate(() => {
            const guest = { id: 'wash-guest', profile: GUEST_PROFILES[0], state: 'washer', requests: new Set() };
            resetWait(guest);
            game.guests.set(guest.id, guest);
            renderGuests();
        });
        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.locator('#wash-guest .guest-action').click();
        expect(await playedSounds(page)).toContain('washer');

        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.clock.runFor(12_200);
        await page.locator('#wash-guest .guest-action').click();
        expect(await playedSounds(page)).toContain('dryer');
    });

    test('warns when a guest becomes unhappy, plays a sting when they leave, and a sound at game over', async ({ page }) => {
        await trackSounds(page);
        await openGame(page);
        await startGame(page);

        await page.evaluate(() => {
            const guest = game.guests.get('guest-1');
            guest.waitLeft = guest.waitMax * 0.3;
            window.__soundsPlayed.length = 0;
        });
        await page.clock.runFor(2000);
        const warnings = (await playedSounds(page)).filter(name => name === 'unhappy');
        expect(warnings).toEqual(['unhappy']);

        await page.evaluate(() => {
            game.guests.get('guest-1').waitLeft = 50;
            window.__soundsPlayed.length = 0;
        });
        await page.clock.runFor(300);
        expect(await playedSounds(page)).toContain('guest-left');
        await expect(page.locator('#upset-guests-display')).toHaveText('1 / 5');

        await page.evaluate(() => { window.__soundsPlayed.length = 0; game.guestsLeft = MAX_GUESTS_LEFT; });
        await page.clock.runFor(300);
        expect(await playedSounds(page)).toContain('game-over');
        await expect(page.getByRole('dialog', { name: 'Shift complete' })).toBeVisible();
    });

    test('plays feedback cues for arrivals, items, donations, sorting, volunteers, and new days', async ({ page }) => {
        await trackSounds(page);
        await openGame(page);
        await startGame(page);

        await page.evaluate(() => {
            game.inventory.razor = 3;
            const giver = { id: 'multi', profile: GUEST_PROFILES[0], state: 'requesting', requests: new Set(['razor', 'shirts']) };
            resetWait(giver);
            game.guests.set('multi', giver);
            renderGuests();
        });

        const runStep = async body => {
            const played = await page.evaluate(code => {
                window.__soundsPlayed.length = 0;
                new Function(code)();
                return window.__soundsPlayed.map(src => src.split('/').pop().replace('.mp3', ''));
            }, body);
            await page.clock.runFor(200);
            return played;
        };

        expect(await runStep("fulfillRequest(game.guests.get('multi'), 'razor')")).toContain('item-given');
        expect(await runStep("fulfillRequest(game.guests.get('multi'), 'shirts')")).toContain('guest-served');
        expect(await runStep(`
            game.inventory.razor = 0;
            const needy = { id: 'needy', profile: GUEST_PROFILES[0], state: 'requesting', requests: new Set(['razor']) };
            resetWait(needy);
            game.guests.set('needy', needy);
            renderGuests();
            fulfillRequest(needy, 'razor');
            game.guests.delete('needy');
            renderGuests();
        `)).toContain('error');

        expect(await runStep("game.nextDropAt = 0; game.supplies.clear(); acceptDonations();")).toContain('donations');
        const sortInfo = await page.evaluate(() => {
            const id = [...game.supplies.keys()][0];
            const type = game.supplies.get(id);
            const wrong = Object.keys(ITEM_TYPES).find(t => t !== type);
            return { id, type, wrong };
        });
        expect(await runStep(`sortSupply('${sortInfo.id}', '${sortInfo.wrong}')`)).toContain('error');
        expect(await runStep(`sortSupply('${sortInfo.id}', '${sortInfo.type}')`)).toContain('sort-ok');
        expect(await runStep("game.score = 500; game.volunteersUntil = 0; callVolunteers();")).toContain('volunteers');
        expect(await runStep("startDay(2);")).toContain('new-day');

        // Arrival chime on a new guest
        await page.clock.runFor(2000);
        await page.evaluate(() => {
            game.nextGuestAt = game.time;
            window.__soundsPlayed.length = 0;
        });
        await page.clock.runFor(150);
        expect(await playedSounds(page)).toContain('arrive');
    });

    test('mutes and unmutes with header button, pause dialog button, and keyboard, and remembers it', async ({ page }) => {
        await trackSounds(page);
        await openGame(page);
        await startGame(page);

        const headerSound = page.locator('#sound-btn');
        await expect(headerSound).toHaveAttribute('aria-pressed', 'true');
        await headerSound.click();
        await expect(headerSound).toHaveAttribute('aria-pressed', 'false');
        await expect(headerSound).toHaveAttribute('aria-label', 'Sound off');

        await page.evaluate(() => { window.__soundsPlayed.length = 0; });
        await page.locator('#guest-1 .guest-action').click();
        expect(await playedSounds(page)).toEqual([]);

        await page.getByRole('button', { name: 'Pause' }).first().click();
        const dialogSound = page.locator('#help-modal .sound-toggle');
        await expect(dialogSound).toHaveAttribute('aria-pressed', 'false');
        await dialogSound.click();
        await expect(dialogSound).toHaveAttribute('aria-pressed', 'true');
        await expect(headerSound).toHaveAttribute('aria-pressed', 'true');
        expect(await playedSounds(page)).toContain('chime');

        await page.getByRole('button', { name: 'Resume shift' }).click();
        await page.keyboard.press('m');
        await expect(headerSound).toHaveAttribute('aria-pressed', 'false');
        await page.reload();
        await expect(page.locator('#sound-btn')).toHaveAttribute('aria-pressed', 'false');
    });

    test('keeps the pause dialog Resume button fully visible on short phones with the sound toggle beside it', async ({ page }) => {
        for (const [width, height] of [[320, 568], [568, 320], [724, 231]]) {
            await page.setViewportSize({ width, height });
            await openGame(page);
            await startGame(page);
            await page.getByRole('button', { name: 'Pause' }).first().click();
            await expect(page.getByRole('button', { name: 'Resume shift' })).toBeInViewport({ ratio: 1 });
            await expect(page.locator('#help-modal .sound-toggle')).toBeInViewport({ ratio: 1 });
            await page.getByRole('button', { name: 'Resume shift' }).click();
        }
    });
});
