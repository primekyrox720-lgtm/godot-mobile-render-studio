import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Editor from "./components/editor/Editor";
import "./styles.css";

// IA Studio (Copilot) uses useQuery/useMutation: without a QueryClientProvider
// React throws "No QueryClient set" when the panel opens and the whole app unmounts (black screen).
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <Editor />
    </QueryClientProvider>
  </React.StrictMode>
);
