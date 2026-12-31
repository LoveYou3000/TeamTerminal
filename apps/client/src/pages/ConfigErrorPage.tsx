/** 配置错误页：.env.* 缺失 TT_SERVER_URL 或地址无效时显示（正常打包不会出现）。 */

import { Alert } from "antd";
import { AppLogo } from "../components/AppLogo";

export function ConfigErrorPage({ error }: { error: string }) {
  return (
    <div className="tt-login">
      <div className="tt-login-card">
        <div className="tt-login-brand">
          <AppLogo size={48} />
          <div>
            <div className="tt-login-name">TeamTerminal</div>
            <div className="tt-login-slogan">团队远程 Linux 终端管理器</div>
          </div>
        </div>
        <div className="tt-login-heading">客户端配置无效</div>
        <div className="tt-login-hint">
          服务器地址在打包时写入客户端，无法在应用里修改。请联系管理员重新打包。
        </div>
        <Alert showIcon type="error" message={error} />
      </div>
    </div>
  );
}
