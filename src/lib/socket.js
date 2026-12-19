// import { io } from "socket.io-client";

// const socket = io("http://localhost:5000");

// export default socket;

import { io } from "socket.io-client";

const socket = io(
  process.env.NEXT_PUBLIC_BACKEND_URL || "https://vchat-backend-71gj.onrender.com/",
);

export default socket;

