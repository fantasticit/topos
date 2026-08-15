export function getUserName(user) {
  return user.name;
}

export function greet(user) {
  return `hello ${getUserName(user)}`;
}

export const shout = (user) => getUserName(user).toUpperCase();
