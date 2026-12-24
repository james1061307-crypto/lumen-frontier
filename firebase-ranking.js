const SDK = 'https://www.gstatic.com/firebasejs/12.6.0/';

let firebaseConnection;

async function connectFirebase() {
    if (!firebaseConnection) {
        firebaseConnection = (async () => {
            const [appSDK, authSDK, dbSDK] = await Promise.all([
                import(SDK + 'firebase-app.js'),
                import(SDK + 'firebase-auth.js'),
                import(SDK + 'firebase-firestore.js')
            ]);

            const config = {
                apiKey: "AIzaSyA3uBumgzqoztEhvGJkMjHsz1ZXjw0gwfQ",
                authDomain: "lumen-frontier.firebaseapp.com",
                projectId: "lumen-frontier",
                storageBucket: "lumen-frontier.firebasestorage.app",
                messagingSenderId: "509218545159",
                appId: "1:509218545159:web:a6fa56ffad4f8c6f55d4a2"
            };

            const app = appSDK.initializeApp(config);
            const auth = authSDK.getAuth(app);
            await auth.authStateReady();

            return {
                auth,
                authSDK,
                db: dbSDK.getFirestore(app),
                dbSDK
            };
        })().catch(error => {
            firebaseConnection = null;
            throw error;
        });
    }

    return firebaseConnection;
}

let identityPromise;

async function getIdentity() {
    const ctx = await connectFirebase();

    if (!ctx.auth.currentUser) {
        if (!identityPromise) {
            identityPromise = ctx.authSDK.signInAnonymously(ctx.auth)
                .finally(() => { identityPromise = null; });
        }
        await identityPromise;
    }

    return { ...ctx, uid: ctx.auth.currentUser.uid };
}

function compareRecords(a, b) {
    return a.mode === 'endless'
        ? b.waves - a.waves || b.score - a.score ||
          a.timeMs - b.timeMs || a.at - b.at ||
          a.id.localeCompare(b.id)
        : b.score - a.score || b.hp - a.hp ||
          a.timeMs - b.timeMs || a.at - b.at ||
          a.id.localeCompare(b.id);
}

const tickets = new Map();

export async function request(path, body, token, nickname) {
    const ctx = await getIdentity();
    const { db, dbSDK: f, uid } = ctx;

    if (path === 'register' || path === 'profile') {
        return { token: uid };
    }

    if (path === 'run') {
        if (token !== uid) throw Error('Identity mismatch');
        const ticket = crypto.randomUUID();
        tickets.set(ticket, {
            uid,
            map: body.map,
            mode: body.mode,
            version: body.version
        });
        return { ticket };
    }

    if (path === 'submit') {
        const ticket = tickets.get(body.ticket);
        const r = body.record;

        if (!ticket || ticket.uid !== uid || token !== uid ||
            ticket.map !== r.map || ticket.mode !== r.mode ||
            ticket.version !== r.version) {
            throw Error('Invalid battle ticket');
        }

        const board = r.map + '_' + r.mode;
        const ref = f.doc(db, 'rankings', board, 'players', uid);

        const record = {
            id: r.id,
            version: r.version,
            map: r.map,
            mode: r.mode,
            waves: r.waves,
            kills: r.kills,
            hp: r.hp,
            score: r.score,
            timeMs: r.timeMs,
            at: r.at,
            title: r.title || '',
            nickname: String(nickname || 'Guardian').trim().slice(0, 20)
        };

        await f.runTransaction(db, async tx => {
            const previous = await tx.get(ref);

            if (!previous.exists() ||
                compareRecords(record, previous.data()) < 0) {
                tx.set(ref, record);
            }
        });

        tickets.delete(body.ticket);
        return { ok: true };
    }

    if (path.startsWith('board?')) {
        const params = new URLSearchParams(path.split('?')[1]);
        const mode = params.get('mode');
        const board = params.get('map') + '_' + mode;

        const ref = f.collection(db, 'rankings', board, 'players');

        const sorting = mode === 'endless'
            ? [
                f.orderBy('waves', 'desc'),
                f.orderBy('score', 'desc')
              ]
            : [
                f.orderBy('score', 'desc'),
                f.orderBy('hp', 'desc')
              ];

        const q = f.query(
            ref,
            ...sorting,
            f.orderBy('timeMs', 'asc'),
            f.orderBy('at', 'asc'),
            f.orderBy('id', 'asc'),
            f.limit(100)
        );

        const snapshot = await f.getDocs(q);

        return {
            entries: snapshot.docs.map(d => d.data())
                .sort(compareRecords)
        };
    }

    throw Error('Unsupported ranking request');
}
