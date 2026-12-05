import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import BackendReady from "./components/BackendReady.jsx";
import "./index.css";
import "./styles/Nav.css";
import "./styles/Layout.css";

createRoot(document.getElementById("root")).render(
    <StrictMode>
        <BackendReady>
            <AuthProvider>
                <App />
            </AuthProvider>
        </BackendReady>
    </StrictMode>
);
