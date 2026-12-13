import ListSubheader from '@mui/material/ListSubheader';
import { IconDots } from '@tabler/icons-react';
import React from 'react';

type NavGroup = {
  navlabel?: boolean;
  subheader?: string;
};

interface ItemType {
  item: NavGroup;
  hideMenu: string | boolean;
}

const NavGroup = ({ item, hideMenu }: ItemType) => {
  return (
    <ListSubheader disableSticky sx={(theme) => ({
      ...theme.typography.overline,
      fontWeight: '700',
      marginTop: theme.spacing(3),
      marginBottom: theme.spacing(0),
      color: 'text.Primary',
      lineHeight: '26px',
      padding: '3px 12px',
      marginLeft: hideMenu ? '' : '-10px',
    })}>
      {hideMenu ? <IconDots size="14" /> : item?.subheader}
    </ListSubheader>
  );
};

export default NavGroup;
