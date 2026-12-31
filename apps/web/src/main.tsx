import React, { Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import "./styles.css";
import { Loading, ToastProvider } from "./ui.tsx";
import Home from "./marketing/Home.tsx";
import Guide from "./marketing/Guide.tsx";
import Help from "./marketing/Help.tsx";
import { Privacy, Terms } from "./marketing/Legal.tsx";
import { PublicSupportChat } from "./marketing/SupportChat.tsx";
import Layout from "./app/Layout.tsx";
import Dashboard from "./app/Dashboard.tsx";
import Experiments from "./app/Experiments.tsx";
import ExperimentDetail from "./app/ExperimentDetail.tsx";
import Flags from "./app/Flags.tsx";
import Personalization from "./app/Personalization.tsx";
import Audiences from "./app/Audiences.tsx";
import Content from "./app/Content.tsx";
import Analytics from "./app/Analytics.tsx";
import AgentReadiness from "./app/AgentReadiness.tsx";
import Agent from "./app/Agent.tsx";
import Agents from "./app/Agents.tsx";
import Developers from "./app/Developers.tsx";
import Review from "./app/Review.tsx";
import Automations from "./app/Automations.tsx";
import Settings from "./app/Settings.tsx";
import Admin from "./app/Admin.tsx";
import Account from "./app/Account.tsx";
import Guard from "./app/Guard.tsx";
import ProductMap from "./app/ProductMap.tsx";
import Planner from "./app/Planner.tsx";
import Assets from "./app/Assets.tsx";
import Commerce from "./app/Commerce.tsx";
import Company, { CompanyMetric } from "./app/Company.tsx";
import Lifecycles from "./app/Lifecycles.tsx";
import Opportunities from "./app/Opportunities.tsx";
import Journeys, { JourneyPage } from "./app/Journeys.tsx";
import Customers from "./app/Customers.tsx";
import Warehouse from "./app/Warehouse.tsx";
import Messages from "./app/Messages.tsx";
import Recommendations from "./app/Recommendations.tsx";
import Explore from "./app/Explore.tsx";
import Email from "./app/Email.tsx";
import PageEditor from "./app/PageEditor.tsx";
import GrowthApps from "./app/GrowthApps.tsx";
import GrowthApp from "./app/GrowthApp.tsx";
import Studio from "./app/Studio.tsx";
// Loaded when someone opens them, so the first page stays quick.
const GrowthPlan = lazy(() => import("./app/hub/GrowthPlan.tsx"));
const Links = lazy(() => import("./app/hub/Links.tsx"));
const Forms = lazy(() => import("./app/hub/Forms.tsx"));
const Reviews = lazy(() => import("./app/hub/Reviews.tsx"));
const Loyalty = lazy(() => import("./app/hub/Loyalty.tsx"));
const Feeds = lazy(() => import("./app/hub/Feeds.tsx"));
const AdReturns = lazy(() => import("./app/hub/AdReturns.tsx"));
const PriceWatch = lazy(() => import("./app/hub/PriceWatch.tsx"));
const Social = lazy(() => import("./app/hub/Social.tsx"));
const Delivery = lazy(() => import("./app/hub/Delivery.tsx"));
const Returns = lazy(() => import("./app/hub/Returns.tsx"));
const Carts = lazy(() => import("./app/hub/Carts.tsx"));
const PublicTracking = lazy(() => import("./marketing/PublicTracking.tsx"));
const Calculators = lazy(() => import("./marketing/Calculators.tsx"));
const StoreImport = lazy(() => import("./app/hub/StoreImport.tsx"));
const PublicForm = lazy(() => import("./marketing/PublicPages.tsx").then((m) => ({ default: m.PublicForm })));
const PublicReturns = lazy(() => import("./marketing/PublicReturns.tsx"));
const PublicReviews = lazy(() => import("./marketing/PublicPages.tsx").then((m) => ({ default: m.PublicReviews })));
const Invitation = lazy(() => import("./marketing/PublicPages.tsx").then((m) => ({ default: m.Invitation })));
import AgentExperience from "./app/AgentExperience.tsx";
import Portal from "./marketing/Portal.tsx";
import Unsubscribe from "./marketing/Unsubscribe.tsx";

// In development Vite serves the store at /showcase.html; in production the API serves /showcase.
function ShowcaseRedirect() {
  window.location.replace(`/showcase.html${window.location.hash}`);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/guide" element={<Guide />} />
          <Route path="/help" element={<Help />} />
          <Route path="/legal/privacy" element={<Privacy />} />
          <Route path="/legal/terms" element={<Terms />} />
          <Route path="/portal" element={<Portal />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="/f/:slug" element={<PublicForm />} />
          <Route path="/reviews" element={<PublicReviews />} />
          <Route path="/returns" element={<PublicReturns />} />
          <Route path="/track" element={<PublicTracking />} />
          <Route path="/calculators" element={<Calculators />} />
          <Route path="/r/:code" element={<Invitation />} />
          <Route path="/showcase" element={<ShowcaseRedirect />} />
          <Route path="/app" element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="account" element={<Account />} />
            <Route path="products" element={<ProductMap />} />
            <Route path="store-import" element={<StoreImport />} />
            <Route element={<Guard module="marketing" />}><Route path="growth" element={<GrowthPlan />} /><Route path="links" element={<Links />} /><Route path="reviews" element={<Reviews />} /><Route path="social" element={<Social />} /><Route path="ad-returns" element={<AdReturns />} /><Route path="price-watch" element={<PriceWatch />} /></Route>
            <Route element={<Guard module="planner" />}><Route path="planner" element={<Planner />} /></Route>
            <Route element={<Guard module="assets" />}><Route path="assets" element={<Assets />} /></Route>
            <Route element={<Guard module="commerce" />}><Route path="commerce" element={<Commerce />} /><Route path="opportunities" element={<Opportunities />} /><Route path="feeds" element={<Feeds />} /><Route element={<Guard module="customers" />}><Route path="delivery" element={<Delivery />} /><Route path="returns" element={<Returns />} /><Route path="carts" element={<Carts />} /></Route></Route>
            <Route element={<Guard module="customers" />}><Route path="customers" element={<Customers />} /><Route path="forms" element={<Forms />} /><Route path="loyalty" element={<Loyalty />} /><Route path="company" element={<Company />} /><Route path="company/:metric" element={<CompanyMetric />} /><Route path="lifecycles" element={<Lifecycles />} /><Route path="journeys" element={<Journeys />} /><Route path="journeys/:id" element={<JourneyPage />} /><Route path="email" element={<Email />} /></Route>
            <Route element={<Guard module="warehouse" />}><Route path="warehouse" element={<Warehouse />} /></Route>
            <Route element={<Guard module="experiments" />}>
              <Route path="experiments" element={<Experiments />} />
              <Route path="experiments/:id" element={<ExperimentDetail />} />
            </Route>
            <Route element={<Guard module="flags" />}><Route path="flags" element={<Flags />} /></Route>
            <Route element={<Guard module="personalization" />}><Route path="personalization" element={<Personalization />} /><Route path="messages" element={<Messages />} /><Route path="recommendations" element={<Recommendations />} /></Route>
            <Route element={<Guard module="audiences" />}><Route path="audiences" element={<Audiences />} /></Route>
            <Route element={<Guard module="content" />}><Route path="content" element={<Content />} /><Route path="content/:id/edit" element={<PageEditor />} /></Route>
            <Route element={<Guard module="analytics" />}><Route path="analytics" element={<Analytics />} /><Route path="explore" element={<Explore />} /></Route>
            <Route element={<Guard module="readiness" />}><Route path="agent-readiness" element={<AgentReadiness />} /><Route path="ai-visitors" element={<AgentExperience />} /></Route>
            <Route element={<Guard module="assistant" />}><Route path="agent" element={<Agent />} /></Route>
            <Route element={<Guard module="agents" />}><Route path="agents" element={<Agents />} /><Route path="studio" element={<Studio />} /></Route>
            <Route element={<Guard module="developers" />}><Route path="developers" element={<Developers />} /></Route>
            <Route element={<Guard module="apps" />}><Route path="apps" element={<GrowthApps />} /><Route path="apps/:appId" element={<GrowthApp />} /><Route path="apps/:appId/:projectId" element={<GrowthApp />} /></Route>
            <Route element={<Guard module="review" />}><Route path="review" element={<Review />} /></Route>
            <Route element={<Guard module="automations" />}><Route path="automations" element={<Automations />} /></Route>
            <Route element={<Guard admin />}>
              <Route path="settings" element={<Settings />} />
              <Route path="admin" element={<Admin />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        <PublicSupportChat />
      </BrowserRouter>
    </ToastProvider>
  </React.StrictMode>,
);
