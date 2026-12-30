import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "../ui.tsx";
import { api } from "../api.ts";
import "./marketing.css";

// Privacy notice and terms of use. The operator's name and contact email come from
// server settings (VIREO_COMPANY_NAME, VIREO_CONTACT_EMAIL), so no rebuild is needed.

interface SiteInfo {
  name: string;
  workspace: string;
  companyName?: string;
  contactEmail?: string;
  publicUrl?: string;
}

function useSite(): SiteInfo {
  const [site, setSite] = useState<SiteInfo>({ name: "Vireo", workspace: "" });
  useEffect(() => {
    api.get<SiteInfo>("/site").then(setSite).catch(() => {});
  }, []);
  return site;
}

function Page({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <div className="mk">
      <header className="mk-nav">
        <div className="mk-nav-inner">
          <Link to="/" style={{ textDecoration: "none" }}><Logo /></Link>
          <div className="actions"><Link className="btn btn-lime" to="/help">Help centre</Link></div>
        </div>
      </header>
      <section className="mk-section mk-legal" style={{ maxWidth: 820, paddingTop: 60 }}>
        <h1 className="mk-h2" style={{ fontSize: 44, marginBottom: 8 }}>{title}</h1>
        <p className="muted small" style={{ marginBottom: 30 }}>Last updated {updated}</p>
        {children}
      </section>
      <footer className="mk-footer" style={{ marginTop: 60 }}>
        <div className="legal">
          <span>© {new Date().getFullYear()} Vireo</span>
          <span><Link to="/legal/privacy">Privacy</Link> · <Link to="/legal/terms">Terms</Link> · <Link to="/help">Help</Link></span>
        </div>
      </footer>
    </div>
  );
}

function Contact({ site }: { site: SiteInfo }) {
  return site.contactEmail
    ? <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
    : <>the contact address shown on this website</>;
}

const UPDATED = "25 December 2026";

export function Privacy() {
  const site = useSite();
  const who = site.companyName || "the operator of this website";
  const rows: [string, string, string][] = [
    ["Visitor ID", "A random ID stored in your browser (localStorage) by the Vireo script", "Show you the same test version on every visit and measure results"],
    ["Page events", "Pages viewed, clicks and conversions you trigger on sites that use Vireo", "Work out which version performs better"],
    ["Visitor attributes", "Device type, country and traffic source the website passes to Vireo", "Decide which audience you belong to"],
    ["Team member account", "Name, email address, profile picture link and account ID from the sign-in provider a team member chooses (Google, Microsoft, GitHub or company SSO)", "Let the right people into the workspace"],
    ["Team member session", "An HttpOnly cookie named vireo_session, with the IP address, browser and time of the sign-in", "Keep the team member signed in and let them end sessions they don't recognise"],
    ["Security log", "Sign-ins and refused sign-ins with the IP address, and who changed what", "Protect accounts and trace changes"],
  ];
  return (
    <Page title="Privacy notice" updated={UPDATED}>
      <p>This notice explains what data this Vireo website collects and why. It is run by <b>{who}</b>. Questions: <Contact site={site} />.</p>
      <h3>What we collect</h3>
      <div className="card" style={{ padding: 0, overflow: "auto", margin: "12px 0 24px" }}>
        <table className="table">
          <thead><tr><th style={{ paddingLeft: 20 }}>Data</th><th>What it is</th><th>Why</th></tr></thead>
          <tbody>{rows.map(([d, w, y]) => <tr key={d}><td style={{ paddingLeft: 20 }}><b>{d}</b></td><td>{w}</td><td>{y}</td></tr>)}</tbody>
        </table>
      </div>
      <h3>What we don't do</h3>
      <ul>
        <li>No advertising trackers and no selling of personal data.</li>
        <li>The showcase store sells nothing and never asks for payment details.</li>
      </ul>
      <h3>Who else receives data</h3>
      <ul>
        <li><b>AI features:</b> when the workspace's AI agents are switched on, the workspace data they need is sent to Anthropic to generate answers.</li>
        <li><b>Webhooks:</b> if the workspace owner configures webhooks or Slack alerts, event summaries are sent to those addresses.</li>
        <li><b>Hosting:</b> the server and database run with the hosting provider chosen by {who}.</li>
      </ul>
      <h3>How long we keep it</h3>
      <p>Event data is kept while the workspace exists or until the workspace owner deletes it. You can clear your visitor ID at any time by clearing this site's data in your browser.</p>
      <h3>Cookies and browser storage</h3>
      <div className="card" style={{ padding: 0, overflow: "auto", margin: "12px 0 24px" }}>
        <table className="table">
          <thead><tr><th style={{ paddingLeft: 20 }}>Name</th><th>Type</th><th>Who gets it</th><th>How long</th></tr></thead>
          <tbody>
            <tr><td style={{ paddingLeft: 20 }}><code>vireo_uid</code></td><td>localStorage</td><td>Visitors to sites using Vireo</td><td>Until you clear site data</td></tr>
            <tr><td style={{ paddingLeft: 20 }}><code>vireo_session</code></td><td>HttpOnly cookie</td><td>Signed-in team members only</td><td>12 hours by default</td></tr>
            <tr><td style={{ paddingLeft: 20 }}><code>vireo_oauth</code></td><td>HttpOnly cookie</td><td>Team members while they sign in</td><td>10 minutes at most</td></tr>
            <tr><td style={{ paddingLeft: 20 }}><code>showcase_profile</code></td><td>localStorage</td><td>Visitors to the showcase store</td><td>Until you clear site data</td></tr>
          </tbody>
        </table>
      </div>
      <p>None of these are used for advertising or shared with ad networks.</p>
      <h3>How we protect data</h3>
      <ul>
        <li>All traffic is encrypted with HTTPS.</li>
        <li>Team members sign in through OAuth 2.0; we never see or store their provider password. A backup admin password, if used, should be stored only as a scrypt hash.</li>
        <li>Sign-in attempts and API calls are rate limited, and every change is written to an audit log.</li>
        <li>Access to the workspace is limited to people the operator authorizes.</li>
      </ul>
      <h3>Legal basis</h3>
      <p>Where data protection law requires one, we rely on legitimate interests (running and improving the websites that use Vireo, and keeping them secure) and, where a website asks for it, your consent.</p>
      <h3>International transfers</h3>
      <p>Data is stored where {who} hosts the service. AI features send the necessary workspace data to Anthropic, which may process it in other countries under its own safeguards.</p>
      <h3>Children</h3>
      <p>Vireo is a business tool and is not directed at children under 16. We do not knowingly collect their data.</p>
      <h3>Your rights</h3>
      <p>Depending on where you live, you can ask to see, correct, export or delete data about you, or object to its use. Write to <Contact site={site} />. We reply within 30 days. You can also complain to your local data protection authority.</p>
      <h3>Changes to this notice</h3>
      <p>We will update the date at the top when this notice changes. Important changes will be announced on this website.</p>
    </Page>
  );
}

export function Terms() {
  const site = useSite();
  const who = site.companyName || "the operator of this website";
  return (
    <Page title="Terms of use" updated={UPDATED}>
      <div className="card" style={{ padding: "12px 16px", marginBottom: 24, background: "#fff8e6" }}>
        <b>Template.</b> These terms are a starting point, not legal advice. Have a lawyer review them before you take paying customers.
      </div>
      <h3>1. Who we are</h3>
      <p>Vireo is provided by <b>{who}</b>. Contact: <Contact site={site} />.</p>
      <h3>2. Using the service</h3>
      <p>You may use Vireo to test, personalize and analyze your own websites and apps. You must not use it to break the law, to collect data you have no right to collect, or to disrupt the service.</p>
      <h3>3. Your account</h3>
      <p>Keep your password and SDK keys secret. You are responsible for what happens under your account.</p>
      <h3>4. Your data</h3>
      <p>You own the content and data you put into Vireo. We process it only to run the service, as described in the <Link to="/legal/privacy">privacy notice</Link>.</p>
      <h3>5. AI features</h3>
      <p>AI agents give suggestions and drafts. Review them before you publish: nothing goes live without approval in the Review queue.</p>
      <h3>6. Showcase store</h3>
      <p>The showcase store at /showcase demonstrates the product. Its products are samples: nothing is sold and no payment is taken.</p>
      <h3>7. Acceptable use</h3>
      <p>You agree not to:</p>
      <ul>
        <li>use Vireo to deceive visitors, for example by showing fake prices, fake reviews or misleading offers;</li>
        <li>collect sensitive personal data (health, finances, passwords) through Vireo attributes or events;</li>
        <li>try to break, overload or get around the security of the service;</li>
        <li>resell or give others access to the service without permission;</li>
        <li>break data protection, consumer or advertising laws that apply to your website.</li>
      </ul>
      <h3>8. Your visitors</h3>
      <p>If you install Vireo on your own website, you are responsible for telling your visitors about it in your privacy notice and for getting any consent your local law requires.</p>
      <h3>9. Intellectual property</h3>
      <p>Vireo, its software and its brand belong to {who}. You keep all rights to your own content and data. You give us permission to use them only to provide the service.</p>
      <h3>10. Fees</h3>
      <p>Any paid plan, its price and billing period will be shown before you buy. [Fill in once pricing is decided.]</p>
      <h3>11. Availability and liability</h3>
      <p>We work to keep Vireo available but provide it "as is". To the extent the law allows, we are not liable for indirect losses, and our total liability is limited to the amount you paid us in the 12 months before the claim.</p>
      <h3>12. Suspension and ending</h3>
      <p>You can stop using Vireo at any time. We may suspend access if these terms are broken or the service is put at risk. When an account ends, you can ask for an export of your data within 30 days, after which it may be deleted.</p>
      <h3>13. Governing law</h3>
      <p>These terms are governed by the laws of [your country or state]. Disputes go to the courts of [city]. [Fill in after registering the business.]</p>
      <h3>14. Changes</h3>
      <p>We may update these terms. The date at the top shows the latest version, and important changes will be announced on this website.</p>
      <h3>15. Contact</h3>
      <p>Questions about these terms: <Contact site={site} />.</p>
    </Page>
  );
}
