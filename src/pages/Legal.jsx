import { Box, Typography, Link as MuiLink, Divider, Alert } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { FONT_MONO } from '../theme.js';

/**
 * Privacy notice and terms.
 *
 * Written from what the code actually does — every third party named here is
 * one the app really sends data to, and every claim is one the implementation
 * supports. It deliberately does not promise encryption at rest, because the
 * database is a SQLite file on an SD card and it isn't encrypted.
 *
 * Reachable signed-out on purpose: a parent or a head of year checking whether
 * this is safe for their students will never get past the login screen, and
 * "you have to sign up to read the privacy policy" is not an answer.
 */

const UPDATED = '24 September 2026';
// The single place the contact address is defined — it appears in both the
// privacy notice and the terms, and a notice whose contact has gone stale is
// worse than no contact at all.
const CONTACT = 'cillianjackkeers@revizenai.co.uk';

function H({ children }) {
  return (
    <Typography variant="h6" sx={{ fontWeight: 800, mt: 4, mb: 1 }}>{children}</Typography>
  );
}

function P({ children }) {
  return (
    <Typography variant="body2" sx={{ mb: 1.5, lineHeight: 1.75 }}>{children}</Typography>
  );
}

function Li({ children }) {
  return (
    <Typography component="li" variant="body2" sx={{ mb: 0.75, lineHeight: 1.7 }}>{children}</Typography>
  );
}

function Shell({ title, children }) {
  return (
    <Box sx={{ maxWidth: 760, mx: 'auto', px: 2, py: 4 }}>
      <Typography sx={{
        fontFamily: FONT_MONO, fontSize: '0.7rem', letterSpacing: '0.16em',
        color: 'text.secondary', mb: 0.5,
      }}>
        REVIZENAI_ // LEGAL
      </Typography>
      <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>{title}</Typography>
      <Typography variant="caption" color="text.secondary">Last updated {UPDATED}</Typography>
      <Divider sx={{ my: 2.5 }} />
      {children}
      <Divider sx={{ my: 3 }} />
      <Typography variant="caption" color="text.secondary">
        <MuiLink component={RouterLink} to="/privacy">Privacy</MuiLink>
        {' · '}
        <MuiLink component={RouterLink} to="/terms">Terms</MuiLink>
        {' · '}
        <MuiLink component={RouterLink} to="/">Back to RevizeNAI</MuiLink>
      </Typography>
    </Box>
  );
}

export function Privacy() {
  return (
    <Shell title="Privacy notice">
      <P>
        RevizeNAI is a revision app for CCEA GCSE and A-level students. This notice explains
        what we collect, why, where it goes and how to get rid of it. It is written to be read,
        not to be survived.
      </P>

      <H>Who is responsible</H>
      <P>
        RevizeNAI is run by a small independent team, not a school or CCEA. We are the data
        controller for the information described here. Contact us at{' '}
        <MuiLink href={`mailto:${CONTACT}`}>{CONTACT}</MuiLink>.
      </P>

      <H>What we collect</H>
      <Box component="ul" sx={{ pl: 3, mb: 2 }}>
        <Li>
          <strong>Your account basics.</strong> If you sign in with Google we receive your email
          address, display name, profile photo and a Google account identifier. If you sign up
          with email, we keep the email address and the name you give. Either way, passwords are
          handled entirely by Google Firebase and stored hashed there: we never see or store
          your password.
        </Li>
        <Li>
          <strong>Your revision work.</strong> Subjects, topics, exam dates, flashcards and how
          well you know them (including a record of each answer, right or wrong, and when, which
          is what schedules your next review), notes, past-paper answers and marks, study
          sessions, homework and settings.
        </Li>
        <Li>
          <strong>A public profile, if you choose a username.</strong> Your display name, photo,
          username, study streak, XP, level and total study minutes. Other signed-in users can
          see this, that is what makes the friends leaderboard work. Your notes, answers and
          marks are never part of it.
        </Li>
        <Li>
          <strong>Decks you choose to share.</strong> If you share one of your own flashcard decks
          with friends, the friends you share it with can see that deck's cards (not your marks,
          answers or notes). They can report it, and three reports hide it until an admin reviews
          it. You can remove a share at any time.
        </Li>
        <Li>
          <strong>Crash reports.</strong> When something breaks, we record the error, the kind of
          page it happened on, your browser and screen size. Record identifiers are stripped, so a
          crash on a topic page is reported as <code>/topic/:id</code>, never the topic itself.
        </Li>
        <Li>
          <strong>How the app is used, anonymously — only if you say yes.</strong> Which pages are
          opened, which buttons and tabs are pressed, and the order you move between pages. This is
          off by default and only switched on if you agree, either when the app asks you once or
          anytime in <strong>Settings</strong>. If your browser sends a Global Privacy Control
          signal, we treat that as a no and never ask. When it is on, it is linked to a random code
          for each visit, never to your account, so we can see how people use the app but
          not who did what. Nothing you type is recorded, and neither is the content of your cards,
          answers or notes. On the friends pages, we don&apos;t record which person you tapped. We
          use it only to work out what to improve.
        </Li>
        <Li>
          <strong>Reminder notifications, if you turn them on.</strong> Your browser gives us a
          push address for this device, which we keep with your account so we can send a daily
          reminder even when the app is closed. The reminder travels through your browser
          maker&apos;s push service (Google, Mozilla or Apple) and says only how many topics are
          due. Turn reminders off in <strong>Settings</strong> and the address is deleted; we also
          delete it as soon as your browser tells us it no longer works.
        </Li>
        <Li>
          <strong>Anything you send us through Feedback, or a card you report.</strong> Feedback
          includes recent error details, to help us reproduce the problem. When you report a
          flashcard, we keep the card and the reason you chose.
        </Li>
      </Box>
      <P>
        We do not use advertising, we do not run third-party analytics or tracking pixels, and we
        do not sell or share your data with anyone for marketing.
      </P>

      <H>Where it is stored</H>
      <P>
        Your revision work is stored on our own server in the United Kingdom, reached over an
        encrypted connection. Sign-in, your public profile, usernames and friend connections are
        handled by Google Firebase. Being straightforward about it: the database file itself is
        not separately encrypted at rest, and the people who run RevizeNAI can technically access
        it, which is how account deletion and support requests get actioned.
      </P>

      <H>Who else sees it</H>
      <Box component="ul" sx={{ pl: 3, mb: 2 }}>
        <Li>
          <strong>Google</strong> (Firebase): sign-in, your public profile, usernames, friends.
        </Li>
        <Li>
          <strong>OpenRouter and Groq</strong>: when an answer is marked by the AI examiner, when
          flashcards or spec statements are generated, or when you photograph handwritten working,
          that text or image is sent to an AI provider to process and the result returned. Do not
          put anything in an answer or a note that you would not want processed this way.
        </Li>
        <Li>
          <strong>Atlassian (Trello)</strong>: feedback you submit becomes a card on our private
          development board.
        </Li>
        <Li>
          <strong>Cloudflare</strong>: carries traffic between you and our server.
        </Li>
      </Box>
      {/* Paused 24 September 2026 with the donate feature (lib/donate.js): the
          Ko-fi page was deleted, so the app no longer takes donations and this
          would describe a route that doesn't exist. Restore alongside it.

      <P>
        Donations go through Ko-fi as an ordinary outbound link. We never see or handle your card
        details.
      </P>
      */}

      <H>How long we keep it</H>
      <P>
        Your revision work is kept while your account exists, because that is the point of spaced
        repetition, a schedule needs your history. Crash reports are cleared once the fault is
        fixed. Anonymous usage data is deleted after 90 days. Delete your account and your data
        goes with it.
      </P>

      <H>Your rights</H>
      <P>
        You can see, correct, export or delete your data. The quickest route is{' '}
        <strong>You → Delete all my data</strong> inside the app, which permanently removes your
        subjects, topics, schedule, flashcards, attempts, notes, stats, streak and friends, and
        signs you out. For anything else, email{' '}
        <MuiLink href={`mailto:${CONTACT}`}>{CONTACT}</MuiLink>. Anonymous usage data is the
        exception: because it is never linked to your account, we can&apos;t find yours to export or
        delete it, which is the point. You also have the right to
        complain to the Information Commissioner&apos;s Office at{' '}
        <MuiLink href="https://ico.org.uk" target="_blank" rel="noopener noreferrer">ico.org.uk</MuiLink>.
      </P>

      <H>Students under 18</H>
      <P>
        RevizeNAI is built for GCSE and A-level students, so most people using it are under 18. We
        collect only what the app needs to work, we do not profile anyone for advertising, and
        everything a student makes is private to them apart from the public profile described
        above. If you are under 13, please ask a parent or guardian before signing up. If you are
        a parent, guardian or school and want an account removed, email us and we will do it.
      </P>

      <H>Cookies and local storage</H>
      <P>
        We do not use tracking or advertising cookies. Google&apos;s sign-in sets what it needs to
        keep you logged in. The app also stores a few things in your browser: your theme, a copy
        of your data so it opens instantly and works offline, your best Match time, which
        celebrations you have already seen, and, only if you&apos;ve agreed to share anonymous
        usage data, the random code for your current visit, which is forgotten when you close the
        tab. Clearing your browser data removes all of it.
      </P>

      <H>Changes</H>
      <P>
        If this notice changes in a way that matters, we will say so in the app rather than
        quietly updating the date.
      </P>
    </Shell>
  );
}

export function Terms() {
  return (
    <Shell title="Terms of use">
      <Alert severity="info" sx={{ mb: 2 }}>
        RevizeNAI is an independent study tool. It is not affiliated with, endorsed by, or
        connected to CCEA.
      </Alert>

      <H>The deal</H>
      <P>
        RevizeNAI is free to use for personal study. Be sensible with it, do not try to break it
        or get at other people&apos;s data, and do not use it to upload anything unlawful or
        abusive. We can suspend an account that does.
      </P>

      <H>Grades, predictions and marking are estimates</H>
      <P>
        Predicted grades, the marks engine, question predictions and AI marking are all estimates
        produced by software. Grade boundaries shift every year and an AI examiner is not a real
        one. Use them to decide what to revise, not to decide you have done enough. We do not
        guarantee any outcome in a real exam.
      </P>

      <H>Your content</H>
      <P>
        Your notes, answers and any material you upload stay yours. You give us permission to
        store and process them only so far as running the app requires, including sending them to
        the AI providers named in the privacy notice when you ask for marking or generation. Only
        upload material you are allowed to upload.
      </P>

      <H>Exam board material</H>
      <P>
        Past papers, mark schemes and specifications are the copyright of CCEA. Material you import
        is processed for your own private study and is not published to other users. Do not use
        RevizeNAI to redistribute exam board material you do not have the right to share.
      </P>

      <H>Availability</H>
      <P>
        The app is provided as-is and free of charge. We run it on modest infrastructure and cannot
        promise it will always be available or that data will never be lost. Keep your own copy of
        anything you cannot afford to lose.
      </P>

      {/* Paused 24 September 2026 with the donate feature (lib/donate.js):
          nothing collects donations now. Restore alongside it.

      <H>Donations</H>
      <P>
        Donations are voluntary, handled by Ko-fi, non-refundable, and buy no extra features. They
        pay for running costs.
      </P>
      */}

      <H>Contact</H>
      <P>
        Questions about these terms: <MuiLink href={`mailto:${CONTACT}`}>{CONTACT}</MuiLink>.
      </P>
    </Shell>
  );
}
