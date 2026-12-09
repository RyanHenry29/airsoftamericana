import { Suspense } from "react";
import { LoginScreen } from "./login/LoginScreen";

/** `/` — mesma tela de autenticação de `/login`, sem sidebar. */
export default function IndexPage() {
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
